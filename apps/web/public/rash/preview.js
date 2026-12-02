// The page is replaced by the first paper posted from the editor that framed it; the dialog reloads the frame for another one.
addEventListener("message", (e) => {
  if (e.source !== parent || typeof e.data !== "string") return;
  document.open(); document.write(e.data); document.close();
}, { once: true });
parent.postMessage("rash-preview-ready", "*"); // no secret in it: it only asks for the paper
