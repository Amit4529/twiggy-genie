import { notice, state } from "./core.js";
let recognition;
export function stopListening() {
  const active = recognition;
  recognition = null;
  active?.abort?.();
}
function stopAudio() {
  stopListening();
  window.speechSynthesis?.cancel();
}
document.addEventListener("twiggy:view", stopAudio);
window.addEventListener("pagehide", stopAudio);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopAudio();
});
export function speak(text) {
  if (!state.sound || !text) return;
  const synth = window.speechSynthesis;
  if (!synth || !window.SpeechSynthesisUtterance) {
    state.sound = false;
    notice(
      "Read aloud isn’t supported here. You can still read the conversation.",
    );
    return;
  }
  try {
    synth.cancel();
    const phrase = new SpeechSynthesisUtterance(text);
    phrase.lang = /[\u0900-\u097f]/.test(text) ? "hi-IN" : "en-IN";
    phrase.onerror = (event) => {
      if (!["interrupted", "canceled"].includes(event.error))
        notice("Read aloud failed. Check the voice settings on this device.");
    };
    synth.speak(phrase);
  } catch {
    notice("Read aloud is unavailable on this device.");
  }
}
export function listen(onText) {
  if (state.busy) return notice("Wait for Genie to finish before speaking.");
  if (recognition) return notice("Already listening…");
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition)
    return notice(
      "Voice input is unavailable here. Try Chrome on localhost or HTTPS.",
    );
  try {
    window.speechSynthesis?.cancel();
    const input = new Recognition();
    recognition = input;
    input.lang = "en-IN";
    input.interimResults = false;
    input.onstart = () => notice("Listening…");
    input.onend = () => {
      if (recognition === input) recognition = null;
    };
    input.onerror = (event) => {
      if (recognition !== input) return;
      input.onend();
      const blocked = ["not-allowed", "service-not-allowed"].includes(
        event.error,
      );
      notice(
        blocked
          ? "Microphone access is blocked. Allow it in your browser or type instead."
          : "Couldn’t hear you. Check microphone access or type instead.",
      );
    };
    input.onresult = (event) => {
      if (recognition !== input) return;
      const result = event.results?.[event.resultIndex ?? 0];
      if (result?.isFinal === false) return;
      input.onend();
      const text = result?.[0]?.transcript?.trim();
      if (!text) return notice("No speech detected. Please try again.");
      if (state.busy)
        return notice(
          "Genie is still replying. Please repeat that in a moment.",
        );
      state.sound = true;
      onText(text);
    };
    input.start();
  } catch {
    recognition = null;
    notice("Couldn’t start the microphone. Check access or type instead.");
  }
}
