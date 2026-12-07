// Invoked by the offline importer on macOS. Each output line describes one physical PDF page.
import Foundation
import AppKit
import PDFKit
import Vision

guard CommandLine.arguments.count >= 3,
      let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])) else { exit(1) }

for arg in CommandLine.arguments.dropFirst(2) {
    guard let number = Int(arg), let page = document.page(at: number - 1) else { exit(1) }
    try autoreleasepool {
        let bounds = page.bounds(for: .cropBox)
        let scale = 1450 / max(bounds.width, bounds.height)
        let size = CGSize(width: bounds.width * scale, height: bounds.height * scale)
        let thumbnail = page.thumbnail(of: size, for: .cropBox)
        guard let image = thumbnail.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(1) }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        let result: [String: Any] = ["pdfPage": number, "text": lines.joined(separator: "\n")]
        let data = try JSONSerialization.data(withJSONObject: result)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([10]))
    }
}
