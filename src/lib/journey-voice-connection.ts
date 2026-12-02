/** Wait for both media and the provider event channel before showing the conversation as live. */
export function waitForVoiceConnection(pc: RTCPeerConnection, channel: RTCDataChannel, timeoutMs = 12_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("Voice connection timed out")), timeoutMs);
    function finish(error?: Error) {
      clearTimeout(timeout);
      pc.removeEventListener("connectionstatechange", check);
      channel.removeEventListener("open", check);
      channel.removeEventListener("close", check);
      if (error) reject(error);
      else resolve();
    }
    function check() {
      if (pc.connectionState === "failed" || pc.connectionState === "closed" || channel.readyState === "closed") {
        finish(new Error("Voice connection closed during setup"));
      } else if (pc.connectionState === "connected" && channel.readyState === "open") {
        finish();
      }
    }
    pc.addEventListener("connectionstatechange", check);
    channel.addEventListener("open", check);
    channel.addEventListener("close", check);
    check();
  });
}
