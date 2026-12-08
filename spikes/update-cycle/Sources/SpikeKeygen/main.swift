// Makes a throwaway Ed25519 key pair for the spike's feed without touching any keychain.
// Usage: spike-keygen <private-key-file>. Writes the 32-byte seed, base64, to the file
// (the form `sign_update --ed-key-file` reads) and prints the public key, base64
// (the form `SUPublicEDKey` takes).
import CryptoKit
import Foundation

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("usage: SpikeKeygen <private-key-file>\n".utf8))
    exit(64)
}
let key = Curve25519.Signing.PrivateKey()
let path = CommandLine.arguments[1]
guard FileManager.default.createFile(
    atPath: path, contents: Data(key.rawRepresentation.base64EncodedString().utf8),
    attributes: [.posixPermissions: 0o600])
else {
    FileHandle.standardError.write(Data("cannot write \(path)\n".utf8))
    exit(73)
}
print(key.publicKey.rawRepresentation.base64EncodedString())
