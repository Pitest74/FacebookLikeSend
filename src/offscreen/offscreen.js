/**
 * Reçoit l'image de l'onglet Facebook, sans rien en faire : ni enregistrement,
 * ni envoi. Tant qu'il est filmé, Chrome continue de le dessiner comme s'il
 * était au premier plan. Fermer ce document arrête la capture.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'FBAI_CAPTURE') return false;
  navigator.mediaDevices
    .getUserMedia({
      audio: false, // capter le son couperait celui de l'onglet
      video: {
        mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: message.id, maxFrameRate: 5 },
      },
    })
    .then((flux) => {
      document.getElementById('v').srcObject = flux;
      sendResponse({ ok: true });
    })
    .catch((err) => sendResponse({ ok: false, error: err.message }));
  return true;
});
