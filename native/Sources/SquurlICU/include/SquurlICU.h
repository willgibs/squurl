// The core's calls into the system's ICU: UTS 46 "domain to ASCII", as the URL standard runs
// it, and the words of a text as text search reads them. ICU's public C headers and libicucore
// ship with the macOS SDK.
#ifndef SQUURL_ICU_H
#define SQUURL_ICU_H

#include <stdint.h>

/// Converts a host (UTF-8, `length` bytes) to ASCII with the URL standard's UTS 46 options
/// (CheckBidi, CheckJoiners, nontransitional; CheckHyphens and VerifyDnsLength off). Writes at
/// most `capacity` bytes to `dest` and returns the full length of the result, or -1 when the host
/// is refused or ICU fails. A result longer than `capacity` is reported by its length alone.
int32_t squurl_domain_to_ascii(const char *host, int32_t length, char *dest, int32_t capacity);

struct sqlite3;

/// Receives one word of a text: its folded characters (UTF-8, `length` bytes, not terminated),
/// the bytes of the text it came from (`start` to `end`), and whether nothing separated it from
/// the word before (`joined`: characters typed together form one phrase). Returns 0 to go on.
typedef int (*SquurlWordSink)(
    void *context, const char *word, int32_t length, int32_t start, int32_t end, int32_t joined);

/// Splits a text (UTF-8, `length` bytes) into the words text search reads (packages/api/README.md,
/// "Text search") and hands each to `sink`. Returns 0, what `sink` stopped with, or -1 when
/// memory ran out.
int32_t squurl_words(const char *text, int32_t length, void *context, SquurlWordSink sink);

/// Registers that rule on a SQLite connection as the FTS5 tokenizer `squurl`. Every connection
/// that reads or writes the search index needs it. Returns a SQLite result code.
int squurl_register_words(struct sqlite3 *db);

/// Lets a connection change what a database says of itself (its `sqlite_master`), which SQLite on
/// macOS refuses otherwise, or refuses it again. Returns a SQLite result code.
int squurl_allow_schema_edits(struct sqlite3 *db, int allow);

/// SQLite's message for the connection's last failure (`sqlite3_errmsg`).
const char *squurl_last_error(struct sqlite3 *db);

#endif
