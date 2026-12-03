// Only the test chord is sent system-wide. Navigation keys target the supplied PID.
import AppKit
import Carbon

func property(_ source: TISInputSource, _ key: CFString) -> String {
  guard let raw = TISGetInputSourceProperty(source, key) else { return "" }
  return String(describing: Unmanaged<AnyObject>.fromOpaque(raw).takeUnretainedValue())
}
func sources(_ all: Bool) -> [TISInputSource] {
  TISCreateInputSourceList(nil, all).takeRetainedValue() as! [TISInputSource]
}
func attr(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, key as CFString, &value) == .success else { return nil }
  return value
}
@main struct Driver {
  static func main() throws {
    let args = CommandLine.arguments
    switch args[1] {
    case "source":
      print(
        property(TISCopyCurrentKeyboardInputSource().takeRetainedValue(), kTISPropertyInputSourceID)
      )
    case "enabled":
      print(sources(false).contains { property($0, kTISPropertyInputSourceID) == args[2] })
    case "enable", "disable", "select":
      let source = sources(args[1] != "select").first {
        property($0, kTISPropertyInputSourceID) == args[2]
      }
      guard let source else { exit(2) }
      let result: OSStatus
      switch args[1] {
      case "enable": result = TISEnableInputSource(source)
      case "disable": result = TISDisableInputSource(source)
      default: result = TISSelectInputSource(source)
      }
      guard result == noErr else {
        print("TIS error", result)
        exit(1)
      }
    case "wake":
      chord()
    default:
      guard let pid = Int32(args[1]) else { exit(2) }
      if args[2] == "state" {
        let info =
          CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
        let windows = info.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid }
        var state: [String: Any] = [
          "visible": windows.contains {
            ($0[kCGWindowBounds as String] as? [String: Double])?["Width"] == 720
          },
          "windowWidths": windows.compactMap {
            ($0[kCGWindowBounds as String] as? [String: Double])?["Width"]
          },
        ]
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        func searchField(_ el: AXUIElement) -> AXUIElement? {
          if attr(el, kAXRoleAttribute) as? String == "AXTextField" { return el }
          for child in attr(el, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
            if let field = searchField(child) { return field }
          }
          return nil
        }
        for window in attr(app, kAXWindowsAttribute) as? [AXUIElement] ?? [] {
          guard attr(window, kAXTitleAttribute) as? String == "prompt-hub",
            let field = searchField(window)
          else { continue }
          state["value"] = attr(field, kAXValueAttribute) as? String ?? ""
          state["inputFocused"] = attr(field, kAXFocusedAttribute) as? Bool ?? false
        }
        if let raw = attr(app, kAXFocusedUIElementAttribute) {
          let el = raw as! AXUIElement
          let role = attr(el, kAXRoleAttribute) as? String ?? ""
          state["role"] = role
          state["title"] = attr(el, kAXTitleAttribute) as? String ?? ""
          if role == "AXTextField" { state["value"] = attr(el, kAXValueAttribute) as? String ?? "" }
        }
        let json = try JSONSerialization.data(withJSONObject: state)
        print(String(decoding: json, as: UTF8.self))
      } else {
        let codes: [String: CGKeyCode] = [
          "up": 126, "down": 125, "left": 123, "right": 124, "enter": 36, "esc": 53, "cmdk": 40,
          "space": 49, "one": 18, "n": 45, "i": 34,
        ]
        for k in args.dropFirst(2) {
          guard let code = codes[k] else { exit(2) }
          func send(_ code: CGKeyCode, down: Bool, command: Bool, modifier: Bool = false) {
            let event = CGEvent(
              keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: code,
              keyDown: down)!
            if modifier { event.type = .flagsChanged }
            event.flags = command ? [.maskCommand] : []
            event.postToPid(pid)
            usleep(22000)
          }
          let command = k == "cmdk"
          if command { send(55, down: true, command: true, modifier: true) }
          send(code, down: true, command: command)
          send(code, down: false, command: command)
          if command { send(55, down: false, command: false, modifier: true) }
          Thread.sleep(forTimeInterval: 0.18)
        }
      }
    }
  }
}
