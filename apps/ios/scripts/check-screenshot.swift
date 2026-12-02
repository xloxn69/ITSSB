import CoreGraphics
import Foundation
import ImageIO

/// Ignore the system status bar and screen edges: a blank launch can still show both.
func hasContent(_ url: URL) -> Bool {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let center = image.cropping(to: CGRect(x: image.width / 10, y: image.height / 8,
                                                 width: image.width * 8 / 10, height: image.height * 3 / 4))
    else { return false }
    let size = 64
    var bytes = [UInt8](repeating: 0, count: size * size * 4)
    return bytes.withUnsafeMutableBytes { buffer in
        guard let context = CGContext(data: buffer.baseAddress, width: size, height: size, bitsPerComponent: 8,
                                      bytesPerRow: size * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return false }
        context.draw(center, in: CGRect(x: 0, y: 0, width: size, height: size))
        return stride(from: 4, to: buffer.count, by: 4).contains { offset in
            (0..<3).contains { channel in
                abs(Int(buffer[offset + channel]) - Int(buffer[channel])) > 2
            }
        }
    }
}

guard CommandLine.arguments.count == 2 else { exit(2) }
let path = CommandLine.arguments[1]
if !hasContent(URL(fileURLWithPath: path)) {
    FileHandle.standardError.write(Data("Screenshot has no visible app content: \(path). Capture the intended state again.\n".utf8))
    exit(1)
}
