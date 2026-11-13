import Foundation
import SquurlCore
import SquurlIPC
import SquurlMCP

// Placeholder CLI. Subcommands (`mcp`, `rpc`, ...) land with the core lane.
let version = "0.0.0"
if CommandLine.arguments.dropFirst().first == "--version" {
    print("squurl \(version)")
} else {
    print("squurl \(version): not implemented yet")
}
