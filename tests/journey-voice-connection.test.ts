import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForVoiceConnection } from "../src/lib/journey-voice-connection.ts";

class Peer extends EventTarget {
  connectionState: RTCPeerConnectionState = "connecting";

  change(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

class Channel extends EventTarget {
  readyState: RTCDataChannelState = "connecting";

  change(state: "open" | "closed") {
    this.readyState = state;
    this.dispatchEvent(new Event(state === "open" ? "open" : "close"));
  }
}

function wait(peer: Peer, channel: Channel, timeout = 1000) {
  return waitForVoiceConnection(peer as unknown as RTCPeerConnection, channel as unknown as RTCDataChannel, timeout);
}

test("Journey waits for both the network connection and provider channel", async () => {
  const peer = new Peer();
  const channel = new Channel();
  let ready = false;
  const connection = wait(peer, channel).then(() => { ready = true; });
  peer.change("connected");
  await Promise.resolve();
  assert.equal(ready, false);
  channel.change("open");
  await connection;
  assert.equal(ready, true);
});

test("Journey can use an already connected peer and open channel", async () => {
  const peer = new Peer();
  const channel = new Channel();
  peer.change("connected");
  channel.change("open");
  await wait(peer, channel);
});

test("Journey leaves setup when the peer fails or the channel closes", async () => {
  const peer = new Peer();
  const channel = new Channel();
  const peerFailure = wait(peer, channel);
  peer.change("failed");
  await assert.rejects(peerFailure, /closed during setup/);

  const channelFailure = wait(new Peer(), channel);
  channel.change("closed");
  await assert.rejects(channelFailure, /closed during setup/);
});

test("Journey leaves setup when a connection stalls", async () => {
  await assert.rejects(wait(new Peer(), new Channel(), 5), /timed out/);
});
