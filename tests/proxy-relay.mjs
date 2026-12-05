// Local unauthenticated CONNECT relay for headless-Chromium live checks.
// Listens on 127.0.0.1:3129, forwards to the VM egress proxy from env
// (credentials read at runtime, never stored). Chromium's own proxy-auth
// handling fails against this proxy; the relay injects the header itself.
import http from "node:http";
import net from "node:net";

const UPSTREAM = new URL(process.env.https_proxy || process.env.HTTPS_PROXY || "");
const AUTH = "Basic " + Buffer.from(`${decodeURIComponent(UPSTREAM.username)}:${decodeURIComponent(UPSTREAM.password)}`).toString("base64");
const HOST = UPSTREAM.hostname;
const PORT = Number(UPSTREAM.port || 3128);

const server = http.createServer();
server.on("connect", (req, socket, _head) => {
  const [host, port] = req.url.split(":");
  const upstream = net.connect(PORT, HOST, () => {
    upstream.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\nProxy-Authorization: ${AUTH}\r\nProxy-Connection: keep-alive\r\n\r\n`);
  });
  let head = Buffer.alloc(0);
  let done = false;
  upstream.on("data", (chunk) => {
    if (done) { socket.write(chunk); return; }
    head = Buffer.concat([head, chunk]);
    const idx = head.indexOf("\r\n\r\n");
    if (idx === -1) return;
    const status = head.subarray(0, idx).toString();
    if (!/^HTTP\/1\.[01] 200/.test(status)) {
      console.error("upstream CONNECT refused:", status.split("\r\n")[0], "for", req.url);
      socket.destroy();
      upstream.destroy();
      return;
    }
    done = true;
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    const rest = head.subarray(idx + 4);
    if (rest.length) socket.write(rest);
    // Forward manually in both directions (no .pipe(): the data handler
    // below is the only upstream->socket forwarder; piping too would
    // duplicate bytes and corrupt the TLS stream).
    socket.on("data", (chunk) => upstream.write(chunk));
  });
  upstream.on("error", (e) => { console.error("upstream error:", e.message); socket.destroy(); });
  socket.on("error", () => upstream.destroy());
});
server.on("request", (_req, res) => {
  // Plain-http proxying is not needed by the suite (all targets are https).
  res.writeHead(501);
  res.end("plain http not supported by this relay");
});
server.listen(3129, "127.0.0.1", () => console.log("relay listening on 127.0.0.1:3129 ->", HOST + ":" + PORT));
