// Pure WebRTC helpers: SDP bitrate cap, stats delta calculation, DataChannel labels, ICE gather wait.

export const DC_LABELS = Object.freeze([
  'protobuf', 'META_HUB', 'SDKVersion', 'detection', 'rtt_probe',
  'cg_publisher', 'cg_sdk', 'cg_sdk_ime', 'cg_sdk_endgame'
]);

export function applyBitrateLimit(sdp, maxKbps) {
  if (!maxKbps || maxKbps <= 0 || !sdp) return sdp;
  return sdp.replace(/m=video[^\r\n]*(?:\r\n|$)(?:c=[^\r\n]*(?:\r\n|$))?(?:b=[^\r\n]*(?:\r\n|$))*/g, (block) => {
    const lines = block.split(/\r\n|\n/).filter((l) => l.startsWith('m=') || l.startsWith('c='));
    return lines.join('\r\n') + '\r\nb=AS:' + maxKbps + '\r\n';
  });
}

export function gatherComplete(peerConn, timeoutMs = 3500) {
  return new Promise((res) => {
    if (peerConn.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, timeoutMs);
    peerConn.onicegatheringstatechange = () => {
      if (peerConn.iceGatheringState === 'complete') {
        clearTimeout(t);
        res();
      }
    };
  });
}

export function computeStatsDelta(inbound, pair, remoteIn, prevStats, now, videoDims = {}) {
  let rtt = null, fps = null, kbps = null, decMs = null, jbMs = null, lossPct = null, jit = null;
  if (pair && pair.currentRoundTripTime != null) rtt = pair.currentRoundTripTime * 1000;
  else if (remoteIn && remoteIn.roundTripTime != null) rtt = remoteIn.roundTripTime * 1000;

  let nextPrev = prevStats;
  let width = videoDims.videoWidth || null;
  let height = videoDims.videoHeight || null;

  if (inbound) {
    const snap = {
      t: now,
      bytes: inbound.bytesReceived || 0,
      frames: inbound.framesDecoded || 0,
      decTime: inbound.totalDecodeTime || 0,
      jbDelay: inbound.jitterBufferDelay || 0,
      jbCount: inbound.jitterBufferEmittedCount || 0,
      lost: inbound.packetsLost || 0,
      recv: inbound.packetsReceived || 0
    };
    if (prevStats) {
      const dt = (now - prevStats.t) / 1000;
      if (dt > 0) {
        kbps = ((snap.bytes - prevStats.bytes) * 8 / dt) / 1000;
        fps = inbound.framesPerSecond != null ? inbound.framesPerSecond : (snap.frames - prevStats.frames) / dt;
      }
      const df = snap.frames - prevStats.frames;
      if (df > 0) {
        decMs = ((snap.decTime - prevStats.decTime) / df) * 1000;
        const dJb = snap.jbCount - prevStats.jbCount;
        jbMs = dJb > 0 ? ((snap.jbDelay - prevStats.jbDelay) / dJb) * 1000 : 0;
      }
      const dLost = snap.lost - prevStats.lost;
      const dRecv = snap.recv - prevStats.recv;
      if (dLost + dRecv > 0) lossPct = Math.max(0, dLost / (dLost + dRecv) * 100);
    } else if (inbound.framesPerSecond != null) {
      fps = inbound.framesPerSecond;
    }
    nextPrev = snap;
    if (inbound.jitter != null) jit = inbound.jitter * 1000;
    width = inbound.frameWidth || videoDims.videoWidth || null;
    height = inbound.frameHeight || videoDims.videoHeight || null;
  }

  const estLat = rtt != null ? Math.round(rtt / 2 + (decMs || 0) + (jbMs || 0)) : null;
  return { nextPrev, rtt, estLat, fps, kbps, jit, lossPct, width, height };
}
