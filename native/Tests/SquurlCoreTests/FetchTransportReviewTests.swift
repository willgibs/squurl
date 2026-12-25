import Darwin
import Foundation
import Network
import Security
import Synchronization
import Testing

@testable import SquurlCore

/// A self-signed certificate for `trusted.example` and 127.0.0.1, made with the system's
/// openssl for this run and kept in memory (never in a keychain).
struct TestIdentity: @unchecked Sendable {
    let identity: sec_identity_t
    let certificate: Data

    init() throws {
        let dir = try TempDir()
        func run(_ arguments: [String]) throws {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/openssl")
            process.arguments = arguments
            process.currentDirectoryURL = dir.url
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            try process.run()
            process.waitUntilExit()
            guard process.terminationStatus == 0 else { throw CocoaError(.executableLoad) }
        }
        try run([
            "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", "k.pem", "-out", "c.pem", "-days", "30", "-subj", "/CN=trusted.example",
            "-addext", "subjectAltName=DNS:trusted.example,IP:127.0.0.1",
            "-addext", "extendedKeyUsage=serverAuth",
        ])
        try run([
            "pkcs12", "-export", "-inkey", "k.pem", "-in", "c.pem", "-out", "i.p12",
            "-passout", "pass:test", "-certpbe", "PBE-SHA1-3DES", "-keypbe", "PBE-SHA1-3DES",
            "-macalg", "sha1",
        ])
        try run(["x509", "-in", "c.pem", "-outform", "DER", "-out", "c.der"])
        let p12 = try Data(contentsOf: dir.url.appending(path: "i.p12"))
        var items: CFArray?
        let options =
            [kSecImportExportPassphrase: "test", kSecImportToMemoryOnly: true] as CFDictionary
        guard SecPKCS12Import(p12 as CFData, options, &items) == errSecSuccess,
            let first = (items as? [[String: Any]])?.first,
            let found = first[kSecImportItemIdentity as String],
            let identity = sec_identity_create(found as! SecIdentity)
        else { throw CocoaError(.fileReadCorruptFile) }
        self.identity = identity
        certificate = try Data(contentsOf: dir.url.appending(path: "c.der"))
    }
}

/// Every address on this machine's own interfaces, with its prefix length; loopback aside.
func ownNetworks() -> [(address: SquurlCore.IPAddress, prefix: Int)] {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0, let first = list else { return [] }
    defer { freeifaddrs(first) }
    var out: [(SquurlCore.IPAddress, Int)] = []
    for entry in sequence(first: first, next: { $0.pointee.ifa_next }) {
        guard let sa = entry.pointee.ifa_addr, let mask = entry.pointee.ifa_netmask else {
            continue
        }
        switch Int32(sa.pointee.sa_family) {
        case AF_INET:
            let a = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                UInt32(bigEndian: $0.pointee.sin_addr.s_addr)
            }
            let m = mask.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                UInt32(bigEndian: $0.pointee.sin_addr.s_addr)
            }
            if a >> 24 != 127 { out.append((.v4(a), m.nonzeroBitCount)) }
        case AF_INET6:
            let a = sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
                withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) }
            }
            let m = mask.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
                withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) }
            }
            if a != Array(repeating: 0, count: 15) + [1] {
                out.append((.v6(a), m.reduce(0) { $0 + $1.nonzeroBitCount }))
            }
        default: continue
        }
    }
    return out
}

@Suite struct FetchReviewAddressTests {
    @Test(arguments: [
        // Teredo carries (obfuscated) IPv4 addresses; refused outright.
        "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "[2001:0:a00:1::1]",
        // Nothing outside 2000::/3 is global unicast.
        "1::1", "4000::1", "e000::1", "64:ff9b:2::808:808", "::1:0:0:1",
    ])
    func reservedIPv6IsRefused(_ host: String) {
        #expect(AddressPolicy.refuses(host: host), "\(host)")
    }

    @Test func addressesOnTheMachinesNetworksAreRefused() {
        let lan: [UInt8] = [0x26, 0x00, 0, 0x01, 0, 0x02, 0, 0x03] + Array(repeating: 0, count: 7)
        let networks = [
            LocalNetwork(address: .v6(lan + [0x10]), prefix: 64),
            LocalNetwork(address: .v4(0x0102_0304), prefix: 24),
        ]
        #expect(AddressPolicy.refuses(.v6(lan + [0x99]), onLink: networks))
        #expect(AddressPolicy.refuses(.v4(0x0102_03FE), onLink: networks))
        // Mapped and NAT64 forms of a local IPv4 address are local too.
        let mapped: [UInt8] = Array(repeating: 0, count: 10) + [0xff, 0xff, 1, 2, 3, 9]
        #expect(AddressPolicy.refuses(.v6(mapped), onLink: networks))
        var outside = lan + [0x10]
        outside[7] = 0x04
        #expect(!AddressPolicy.refuses(.v6(outside), onLink: networks))
        #expect(!AddressPolicy.refuses(.v4(0x0102_0404), onLink: networks))
    }

    @Test func thisMachinesOwnAddressesAndNeighboursAreRefused() {
        for (address, prefix) in ownNetworks() {
            #expect(AddressPolicy.refuses(address), "\(address)")
            // Another host on the same network: the last byte changed.
            if case .v6(var bytes) = address, prefix <= 120 {
                bytes[15] ^= 0x5a
                #expect(AddressPolicy.refuses(.v6(bytes)), "neighbour of \(address)")
            }
            if case .v4(let n) = address, prefix <= 24 {
                #expect(AddressPolicy.refuses(.v4(n ^ 0x5a)), "neighbour of \(address)")
            }
        }
    }
}

@Suite struct FetchReviewTransportTests {
    func sink(_ dir: TempDir, limit: Int = 1000) throws -> BodySink {
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        return BodySink(handle: handle, limit: limit)
    }

    @Test func aCertificateTheSystemDoesNotTrustIsRefused() async throws {
        let id = try TestIdentity()
        let server = try await LoopbackServer(response: LoopbackServer.png, tls: id.identity)
        let dir = try TempDir()
        let names = FixedResolver(["trusted.example": [loopback]])
        let transport = NetworkTransport(resolve: names.resolve, refuses: { _ in false })
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await transport.exchange(
                URL(string: "https://trusted.example:\(server.port)/a.png")!, for: .media,
                guarded: true,
                timeout: .seconds(60), sink: try sink(dir))
        }
        #expect(server.requests.allSatisfy { !$0.contains("GET") })
    }

    @Test func theCertificateMustNameTheHostInTheAddress() async throws {
        let id = try TestIdentity()
        let server = try await LoopbackServer(response: LoopbackServer.png, tls: id.identity)
        let dir = try TempDir()
        let names = FixedResolver([
            "trusted.example": [loopback], "trusted.example.": [loopback],
            "other.example": [loopback],
        ])
        let transport = NetworkTransport(
            resolve: names.resolve, refuses: { _ in false }, anchors: [id.certificate])
        // The same server and the same trusted certificate: only the name differs.
        for url in [
            "https://trusted.example:\(server.port)/a.png",
            "https://trusted.example.:\(server.port)/a.png",
            "https://127.0.0.1:\(server.port)/a.png",
        ] {
            let exchange = try await transport.exchange(
                URL(string: url)!, for: .media, guarded: url.contains("example"),
                timeout: .seconds(60),
                sink: try sink(dir))
            #expect(exchange.status == 200, "\(url)")
        }
        let before = server.requests.count
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await transport.exchange(
                URL(string: "https://other.example:\(server.port)/a.png")!, for: .media,
                guarded: true,
                timeout: .seconds(60), sink: try sink(dir))
        }
        #expect(server.requests.dropFirst(before).allSatisfy { !$0.contains("GET") })
    }

    @Test func aConnectionThroughAProxyIsRefused() async throws {
        // A CONNECT proxy on loopback, applied the way a system proxy would be.
        let proxy = try await LoopbackServer(response: LoopbackServer.png, proxy: true)
        let dir = try TempDir()
        // A documentation address: proxies are skipped for loopback, and through the proxy
        // nothing is sent to it.
        let names = FixedResolver(["img.example": [publicAddress]])
        let endpoint = NWEndpoint.hostPort(
            host: "127.0.0.1", port: NWEndpoint.Port(rawValue: proxy.port)!)
        let transport = NetworkTransport(
            resolve: names.resolve, refuses: { _ in false }, connectTimeout: 5,
            adjust: { parameters in
                // As when a direct connection fails and the system proxy is the fallback.
                parameters.preferNoProxies = false
                let context = NWParameters.PrivacyContext(description: "proxy test")
                context.proxyConfigurations = [ProxyConfiguration(httpCONNECTProxy: endpoint)]
                parameters.setPrivacyContext(context)
            })
        let body = try sink(dir)
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await transport.exchange(
                URL(string: "http://img.example:8080/a.png")!, for: .media, guarded: true,
                timeout: .seconds(60), sink: body)
        }
        #expect(body.count == 0)
        #expect(proxy.connections == 1)
        #expect(proxy.requests.allSatisfy { !$0.contains("GET") })
    }
}

@Suite struct FetchReviewParserTests {
    @Test(arguments: [
        "HTTP/1.1 200 OK\r\nContent-Length: ", "HTTP/1.1 200 OK\r\nContent-Length: 5,",
        "HTTP/1.1 200 OK\r\nContent-Length: ,5", "HTTP/1.1 200 OK\r\nContent-Length: 5,,5",
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: \r\nContent-Length: 5",
    ])
    func emptyFramingHeadersAreRefused(_ head: String) {
        #expect(throws: FetchFailure.unreachable) {
            _ = try HTTPResponseReader<Chunks>.parse(Data(head.utf8))
        }
    }
}
