#include "SquurlICU.h"

#include <dispatch/dispatch.h>
#include <unicode/uidna.h>

// Errors the URL standard does not count: empty, too long and hyphenated labels.
static const uint32_t ignored_errors = UIDNA_ERROR_EMPTY_LABEL | UIDNA_ERROR_LABEL_TOO_LONG
    | UIDNA_ERROR_DOMAIN_NAME_TOO_LONG | UIDNA_ERROR_LEADING_HYPHEN
    | UIDNA_ERROR_TRAILING_HYPHEN | UIDNA_ERROR_HYPHEN_3_4;

static UIDNA *converter(void) {
    // Opened once; a UIDNA is immutable and safe to share between threads.
    static UIDNA *shared = NULL;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        UErrorCode status = U_ZERO_ERROR;
        UIDNA *opened = uidna_openUTS46(
            UIDNA_CHECK_BIDI | UIDNA_CHECK_CONTEXTJ | UIDNA_NONTRANSITIONAL_TO_ASCII, &status);
        shared = U_SUCCESS(status) ? opened : NULL;
    });
    return shared;
}

int32_t squurl_domain_to_ascii(const char *host, int32_t length, char *dest, int32_t capacity) {
    UIDNA *idna = converter();
    if (idna == NULL) return -1;
    UIDNAInfo info = UIDNA_INFO_INITIALIZER;
    UErrorCode status = U_ZERO_ERROR;
    int32_t written = uidna_nameToASCII_UTF8(idna, host, length, dest, capacity, &info, &status);
    if (status == U_BUFFER_OVERFLOW_ERROR) status = U_ZERO_ERROR;
    if (U_FAILURE(status) || (info.errors & ~ignored_errors) != 0) return -1;
    return written;
}
