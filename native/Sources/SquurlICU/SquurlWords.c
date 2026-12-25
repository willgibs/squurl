// The words of a text, as text search reads them (packages/api/README.md, "Text search"): the
// one rule the search index, `items.matches` and the query builder share, registered with SQLite
// as the FTS5 tokenizer `squurl`. The same rule is written out for the mock core in
// packages/api/src/text-search.ts; conformance/text-pairs.json holds the two equal.
//
// A text is read in two passes. The first reads each character as what it stands for: a
// character of the Halfwidth and Fullwidth Forms block as its compatibility form (NFKC, with the
// voicing marks that follow it); any other character composed (NFC) with the marks that follow
// it, and then a Hangul syllable as its jamo, a letter of the five scripts whose marks are
// ignored as its canonical decomposition; and every character with its case folded. The second
// splits what that gives into words, each with the place (in bytes) of the characters it came
// from.

#include "SquurlICU.h"

#include <CoreFoundation/CoreFoundation.h>
#include <dispatch/dispatch.h>
#include <sqlite3.h>
#include <stdlib.h>
#include <string.h>
#include <unicode/uchar.h>
#include <unicode/utf16.h>
#include <unicode/utf8.h>

// MARK: Scripts

enum { FIVE_COUNT = 5, SEVEN_COUNT = 7 };
static int32_t five[FIVE_COUNT];    // Marks are ignored: Latin, Greek, Cyrillic, Arabic, Hebrew.
static int32_t seven[SEVEN_COUNT];  // Written without spaces: each character is a word.

static void load_scripts(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        const char *ignored[FIVE_COUNT] = {"Latin", "Greek", "Cyrillic", "Arabic", "Hebrew"};
        const char *unspaced[SEVEN_COUNT] = {
            "Han", "Hiragana", "Katakana", "Thai", "Lao", "Khmer", "Myanmar"};
        for (int i = 0; i < FIVE_COUNT; i++)
            five[i] = u_getPropertyValueEnum(UCHAR_SCRIPT, ignored[i]);
        for (int i = 0; i < SEVEN_COUNT; i++)
            seven[i] = u_getPropertyValueEnum(UCHAR_SCRIPT, unspaced[i]);
    });
}

static int in_scripts(UChar32 c, const int32_t *scripts, int count) {
    int32_t script = u_getIntPropertyValue(c, UCHAR_SCRIPT);
    for (int i = 0; i < count; i++)
        if (scripts[i] == script) return 1;
    return 0;
}

// Letters of script Common whose Script_Extensions include Hiragana or Katakana (the SDK has no
// uscript.h to ask): the prolonged sound mark, the vertical kana repeat marks, the masu mark.
static int kana_extension(UChar32 c) {
    return (c >= 0x3031 && c <= 0x3035) || c == 0x303C || c == 0x30FC || c == 0xFF70
        || c == 0xFF9E || c == 0xFF9F;
}

// MARK: The first pass

typedef struct {
    UChar32 c;
    int32_t start, end;  // Bytes of the source the character came from.
} Place;

typedef struct {
    Place *points;
    int32_t count, capacity;
} Placed;

static int push(Placed *p, UChar32 c, int32_t start, int32_t end) {
    if (p->count == p->capacity) {
        int32_t capacity = p->capacity ? p->capacity * 2 : 64;
        Place *grown = realloc(p->points, (size_t)capacity * sizeof(Place));
        if (!grown) return 0;
        p->points = grown;
        p->capacity = capacity;
    }
    p->points[p->count++] = (Place){u_foldCase(c, U_FOLD_CASE_DEFAULT), start, end};
    return 1;
}

// Normalizes a few UTF-16 units through CoreFoundation (the SDK has no unorm2.h) and pushes the
// result's characters, each placed at the whole source.
static int push_normalized(
    Placed *p, const UChar *units, int32_t length, CFStringNormalizationForm form, int32_t start,
    int32_t end)
{
    CFMutableStringRef string = CFStringCreateMutable(kCFAllocatorDefault, 0);
    if (!string) return 0;
    CFStringAppendCharacters(string, (const UniChar *)units, length);
    CFStringNormalize(string, form);
    // CoreFoundation's form KC leaves a half-width voicing mark uncomposed (`ｶﾞ` reads
    // U+30AB U+3099); composing again gives `ガ`, as NFKC does.
    if (form == kCFStringNormalizationFormKC) CFStringNormalize(string, kCFStringNormalizationFormC);
    UniChar out[64];
    CFIndex count = CFStringGetLength(string);
    if (count > 64) count = 64;
    CFStringGetCharacters(string, CFRangeMake(0, count), out);
    CFRelease(string);
    int ok = 1;
    for (int32_t i = 0; i < count && ok;) {
        UChar32 c;
        U16_NEXT(out, i, count, c);
        ok = push(p, c, start, end);
    }
    return ok;
}

// One character as search reads it, before the case is folded (by `push`).
static int push_character(Placed *p, UChar32 c, int32_t start, int32_t end) {
    if (c >= 0xAC00 && c <= 0xD7A3) {  // A Hangul syllable: its leading, vowel and trailing jamo.
        int32_t s = c - 0xAC00;
        if (!push(p, 0x1100 + s / 588, start, end)) return 0;
        if (!push(p, 0x1161 + (s % 588) / 28, start, end)) return 0;
        return s % 28 == 0 || push(p, 0x11A7 + s % 28, start, end);
    }
    if (in_scripts(c, five, FIVE_COUNT)
        && u_getIntPropertyValue(c, UCHAR_DECOMPOSITION_TYPE) == U_DT_CANONICAL)
    {
        UChar units[2];
        int32_t length = 0;
        U16_APPEND_UNSAFE(units, length, c);
        return push_normalized(p, units, length, kCFStringNormalizationFormD, start, end);
    }
    return push(p, c, start, end);
}

// ICU's normalizer, which libicucore exports but the SDK declares nowhere (it has no unorm2.h):
// ICU's own declarations. CoreFoundation's form C is not used for composing: it composes a
// supplementary character as the BMP character of its low 16 bits (U+10041 followed by U+0301
// gives U+00C1).
typedef struct UNormalizer2 UNormalizer2;
const UNormalizer2 *unorm2_getNFCInstance(UErrorCode *error);
int32_t unorm2_normalize(
    const UNormalizer2 *normalizer, const UChar *source, int32_t length, UChar *destination,
    int32_t capacity, UErrorCode *error);

enum { MOST_MARKS = 30 };  // Marks composed with one character: Unicode's stream-safe bound.

static int is_mark(UChar32 c) {
    int8_t type = u_charType(c);
    return type == U_NON_SPACING_MARK || type == U_COMBINING_SPACING_MARK
        || type == U_ENCLOSING_MARK;
}

// A character and the marks after it, composed (NFC) through ICU, each character of
// that read by `push_character`. When composition changes nothing, each keeps its own place;
// otherwise each is placed at the whole run. `ends[k]` is the byte after `run[k]`.
static int push_composed(
    Placed *p, const UChar32 *run, const int32_t *ends, int32_t n, int32_t start)
{
    // A character alone whose NFC quick check is not "no" (0) is its own composition.
    if (n == 1 && u_getIntPropertyValue(run[0], UCHAR_NFC_QUICK_CHECK) != 0)
        return push_character(p, run[0], start, ends[0]);
    UChar units[2 * (MOST_MARKS + 1)], out[4 * (MOST_MARKS + 1)];  // NFC at most triples.
    int32_t count = 0;
    for (int32_t k = 0; k < n; k++) U16_APPEND_UNSAFE(units, count, run[k]);
    UErrorCode error = U_ZERO_ERROR;
    const UNormalizer2 *nfc = unorm2_getNFCInstance(&error);
    int32_t length = U_SUCCESS(error)
        ? unorm2_normalize(nfc, units, count, out, 4 * (MOST_MARKS + 1), &error)
        : 0;
    int ok = 1;
    if (U_FAILURE(error)
        || (length == count && memcmp(out, units, (size_t)count * sizeof(UChar)) == 0))
    {
        for (int32_t k = 0; k < n && ok; k++)
            ok = push_character(p, run[k], k ? ends[k - 1] : start, ends[k]);
        return ok;
    }
    for (int32_t i = 0; i < length && ok;) {
        UChar32 c;
        U16_NEXT(out, i, length, c);
        ok = push_character(p, c, start, ends[n - 1]);
    }
    return ok;
}

static int read_points(const char *text, int32_t length, Placed *p) {
    int32_t i = 0;
    while (i < length) {
        int32_t start = i;
        UChar32 c;
        U8_NEXT(text, i, length, c);
        if (c < 0) c = 0xFFFD;  // Bytes that are not UTF-8 separate words.
        if (c < 0xFF00 || c > 0xFFEF) {
            // The character and the marks after it (at most 30), composed: `か` followed by
            // U+3099 is `が`.
            UChar32 run[MOST_MARKS + 1] = {c};
            int32_t ends[MOST_MARKS + 1] = {i};
            int32_t n = 1;
            while (n <= MOST_MARKS && i < length) {
                int32_t next = i;
                UChar32 mark;
                U8_NEXT(text, next, length, mark);
                if (mark < 0 || !is_mark(mark)) break;
                run[n] = mark;
                ends[n++] = i = next;
            }
            if (!push_composed(p, run, ends, n, start)) return 0;
            continue;
        }
        // A full-width or half-width form, with the half-width voicing marks after it (at most
        // eight; after a half-width kana, U+FF65 to U+FF9F, the combining ones too), read as its
        // compatibility form: `ｶﾞ` and `ｶ` followed by U+3099 are `ガ`.
        int kana = c >= 0xFF65 && c <= 0xFF9F;
        UChar units[2 * 9];
        int32_t count = 0;
        U16_APPEND_UNSAFE(units, count, c);
        for (int marks = 0; marks < 8 && i < length; marks++) {
            int32_t next = i;
            UChar32 mark;
            U8_NEXT(text, next, length, mark);
            if (mark != 0xFF9E && mark != 0xFF9F && !(kana && (mark == 0x3099 || mark == 0x309A)))
                break;
            U16_APPEND_UNSAFE(units, count, mark);
            i = next;
        }
        if (!push_normalized(p, units, count, kCFStringNormalizationFormKC, start, i)) return 0;
    }
    return 1;
}

// MARK: The second pass

typedef enum { SEPARATOR, WORD, UNSPACED, MARK, IGNORED } Kind;

static Kind kind_of(UChar32 c) {
    if (c == 0x0640) return IGNORED;  // Arabic tatweel only stretches a word.
    // Private use makes words. Apple's ICU gives some of the area properties of its own.
    if ((c >= 0xE000 && c <= 0xF8FF) || (c >= 0xF0000 && (c & 0xFFFF) <= 0xFFFD))
        return WORD;
    switch (u_charType(c)) {
    case U_NON_SPACING_MARK:
    case U_COMBINING_SPACING_MARK:
    case U_ENCLOSING_MARK:
        return MARK;
    case U_UPPERCASE_LETTER:
    case U_LOWERCASE_LETTER:
    case U_TITLECASE_LETTER:
    case U_MODIFIER_LETTER:
    case U_OTHER_LETTER:
    case U_DECIMAL_DIGIT_NUMBER:
    case U_LETTER_NUMBER:
    case U_OTHER_NUMBER:
    case U_PRIVATE_USE_CHAR:
        return in_scripts(c, seven, SEVEN_COUNT) || kana_extension(c) ? UNSPACED : WORD;
    default:
        return SEPARATOR;
    }
}

typedef struct {
    char *bytes;
    int32_t length, capacity;
    int32_t start, end;
    int open;          // A word is being read.
    int unspaced;      // It is one character of the seven scripts (and its marks).
    int marks_ignored; // Its last letter is of the five scripts: a non-spacing mark goes.
    int joined;        // Nothing separated it from the word before.
} Word;

static int append(Word *w, UChar32 c) {
    if (w->length + U8_MAX_LENGTH > w->capacity) {
        int32_t capacity = w->capacity ? w->capacity * 2 : 64;
        char *grown = realloc(w->bytes, (size_t)capacity);
        if (!grown) return 0;
        w->bytes = grown;
        w->capacity = capacity;
    }
    U8_APPEND_UNSAFE(w->bytes, w->length, c);
    return 1;
}

int32_t squurl_words(
    const char *text, int32_t length, void *context, SquurlWordSink sink)
{
    load_scripts();
    Placed p = {0};
    Word w = {0};
    int32_t result = 0;
    if (!read_points(text, length, &p)) result = -1;
    int joined = 0;
    for (int32_t i = 0; i <= p.count && result == 0; i++) {
        Kind kind = i < p.count ? kind_of(p.points[i].c) : SEPARATOR;
        UChar32 c = i < p.count ? p.points[i].c : 0;
        if (kind == IGNORED || (kind == MARK && w.open && w.marks_ignored
                                && u_charType(c) == U_NON_SPACING_MARK))
        {
            if (w.open) w.end = p.points[i].end;
            continue;
        }
        if (kind == MARK && !w.open) continue;  // A mark with no letter before it.
        int extends = w.open
            && ((kind == MARK && !w.marks_ignored) || (kind == WORD && !w.unspaced));
        if (extends) {
            if (!append(&w, c)) result = -1;
            w.end = p.points[i].end;
            if (kind == WORD) w.marks_ignored = in_scripts(c, five, FIVE_COUNT);
            continue;
        }
        if (w.open) {
            int stop = sink(context, w.bytes, w.length, w.start, w.end, w.joined);
            if (stop) result = stop;
            w.open = 0;
            joined = 1;
        }
        if (kind == SEPARATOR || kind == MARK) {
            joined = 0;
            continue;
        }
        w.length = 0;
        w.open = 1;
        w.unspaced = kind == UNSPACED;
        w.marks_ignored = in_scripts(c, five, FIVE_COUNT);
        w.start = p.points[i].start;
        w.end = p.points[i].end;
        w.joined = joined;
        if (!append(&w, c)) result = -1;
    }
    free(p.points);
    free(w.bytes);
    return result;
}

// MARK: The FTS5 tokenizer

typedef struct {
    void *context;
    int (*token)(void *, int, const char *, int, int, int);
} Forward;

static int forward(
    void *context, const char *word, int32_t length, int32_t start, int32_t end, int32_t joined)
{
    (void)joined;
    Forward *f = context;
    return f->token(f->context, 0, word, length, start, end);
}

static int tokenizer_create(void *unused, const char **arguments, int count, Fts5Tokenizer **out) {
    (void)unused;
    (void)arguments;
    static int instance;
    if (count != 0) return SQLITE_ERROR;  // The rule takes no options.
    *out = (Fts5Tokenizer *)&instance;
    return SQLITE_OK;
}

static void tokenizer_delete(Fts5Tokenizer *tokenizer) { (void)tokenizer; }

static int tokenizer_tokenize(
    Fts5Tokenizer *tokenizer, void *context, int flags, const char *text, int length,
    int (*token)(void *, int, const char *, int, int, int))
{
    (void)tokenizer;
    (void)flags;  // Texts and queries are read alike.
    Forward f = {context, token};
    int32_t result = squurl_words(text, length, &f, forward);
    return result < 0 ? SQLITE_NOMEM : result;
}

int squurl_register_words(struct sqlite3 *db) {
    fts5_api *api = NULL;
    sqlite3_stmt *statement = NULL;
    int rc = sqlite3_prepare_v2(db, "SELECT fts5(?1)", -1, &statement, NULL);
    if (rc != SQLITE_OK) return rc;
    sqlite3_bind_pointer(statement, 1, (void *)&api, "fts5_api_ptr", NULL);
    sqlite3_step(statement);
    rc = sqlite3_finalize(statement);
    if (rc != SQLITE_OK) return rc;
    if (!api || api->iVersion < 2) return SQLITE_ERROR;
    fts5_tokenizer tokenizer = {tokenizer_create, tokenizer_delete, tokenizer_tokenize};
    return api->xCreateTokenizer(api, "squurl", NULL, &tokenizer, NULL);
}

int squurl_allow_schema_edits(struct sqlite3 *db, int allow) {
    return sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, allow ? 0 : 1, NULL);
}

const char *squurl_last_error(struct sqlite3 *db) { return sqlite3_errmsg(db); }
