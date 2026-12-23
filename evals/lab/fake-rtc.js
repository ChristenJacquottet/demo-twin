// Browser-only fixture. Keep the capture devices and peer off the network.
(() => {
  const devices = navigator.mediaDevices;
  devices.getUserMedia = devices.getDisplayMedia = async () =>
    new AudioContext().createMediaStreamDestination().stream;
  const channels = [];
  Object.assign(window, {
    RTCPeerConnection: class {
      createDataChannel() {
        const channel = { close() {} };
        channels.push(channel);
        return channel;
      }
      addTrack() {}
      async createOffer() {
        return { sdp: "fake-offer" };
      }
      async setLocalDescription() {}
      async setRemoteDescription(answer) {
        if (answer.sdp !== "fake-answer") throw Error("Bad stub answer");
        document.documentElement.dataset.offers = String(channels.length);
      }
      close() {}
    },
  });
  window.addEventListener("synthetic-message", (e) => {
    const { channel, payload } = e.detail;
    channels[channel].onmessage?.call(
      channels[channel],
      new MessageEvent("message", { data: JSON.stringify(payload) })
    );
  });
})();
