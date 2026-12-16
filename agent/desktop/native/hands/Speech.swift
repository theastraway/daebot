// Speech to text on this Mac. If the on-device model is missing it says so; it never falls back to a server.
import AVFoundation
import Speech

final class Listener {
  static let shared = Listener()
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?

  static var micOk: Bool { AVCaptureDevice.authorizationStatus(for: .audio) == .authorized }
  static var speechOk: Bool { SFSpeechRecognizer.authorizationStatus() == .authorized }

  func start(_ locale: String?) throws {
    cancel()
    guard Listener.micOk, Listener.speechOk else { throw HandsError("no_permission", "Microphone and Speech Recognition must be on for this app in System Settings, Privacy & Security.") }
    guard let rec = SFSpeechRecognizer(locale: locale.map { Locale(identifier: $0) } ?? Locale.current), rec.isAvailable else { throw HandsError("unsupported", "Speech recognition is not available for this language.") }
    guard rec.supportsOnDeviceRecognition else { throw HandsError("unsupported", "This Mac has no on-device speech model for this language. Turn on Dictation in System Settings, Keyboard to download it.") }
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.requiresOnDeviceRecognition = true
    req.shouldReportPartialResults = true
    let eng = AVAudioEngine()
    let fmt = eng.inputNode.outputFormat(forBus: 0)
    guard fmt.sampleRate > 0, fmt.channelCount > 0 else { throw HandsError("failed", "No microphone was found.") }
    eng.inputNode.installTap(onBus: 0, bufferSize: 1024, format: fmt) { buf, _ in req.append(buf) }
    eng.prepare()
    do { try eng.start() } catch { eng.inputNode.removeTap(onBus: 0); throw HandsError("failed", "The microphone did not start.") }
    engine = eng; request = req
    task = rec.recognitionTask(with: req) { [weak self] r, e in
      guard let self, self.request === req else { return }
      if let r { Wire.event("speech", ["text": r.bestTranscription.formattedString, "final": r.isFinal]) }
      if r?.isFinal == true || e != nil {
        if r?.isFinal != true, let e { Wire.event("speech.error", ["error": e.localizedDescription]) }
        self.cancel()
      }
    }
  }

  /// The key was released: stop the microphone and let the last words come through.
  func finish() {
    engine?.stop(); engine?.inputNode.removeTap(onBus: 0); engine = nil
    request?.endAudio()
  }
  func cancel() { finish(); request = nil; task?.cancel(); task = nil }
}
