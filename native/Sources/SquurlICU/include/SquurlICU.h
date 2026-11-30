// The one ICU call the core makes: UTS 46 "domain to ASCII", as the URL standard runs it.
// ICU's public C header (unicode/uidna.h) and libicucore ship with the macOS SDK.
#ifndef SQUURL_ICU_H
#define SQUURL_ICU_H

#include <stdint.h>

/// Converts a host (UTF-8, `length` bytes) to ASCII with the URL standard's UTS 46 options
/// (CheckBidi, CheckJoiners, nontransitional; CheckHyphens and VerifyDnsLength off). Writes at
/// most `capacity` bytes to `dest` and returns the full length of the result, or -1 when the host
/// is refused or ICU fails. A result longer than `capacity` is reported by its length alone.
int32_t squurl_domain_to_ascii(const char *host, int32_t length, char *dest, int32_t capacity);

#endif
