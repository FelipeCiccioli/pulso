#!/usr/bin/env python3
"""Servidor local de Pulso: sirve public/ con fallback SPA y expone la IP de la red.

  python3 server.py            → http://localhost:5173   (celus por http://<IP-LAN>:5173)
  python3 server.py --https    → https con certificado autofirmado (necesario para la voz en el celu)
"""
import argparse, http.server, json, os, socket, ssl, subprocess, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")
CERT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cert")


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/lan.json":
            body = json.dumps({"origin": self.server.lan_origin}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        # Fallback SPA: rutas sin extensión que no existen → index.html
        if "." not in os.path.basename(path) and not os.path.exists(os.path.join(ROOT, path.lstrip("/"))):
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, fmt, *args):
        pass


def ensure_cert(ip):
    os.makedirs(CERT_DIR, exist_ok=True)
    cert, key = os.path.join(CERT_DIR, "cert.pem"), os.path.join(CERT_DIR, "key.pem")
    if not (os.path.exists(cert) and os.path.exists(key)):
        subprocess.run([
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
            "-keyout", key, "-out", cert, "-subj", "/CN=pulso.local",
            "-addext", f"subjectAltName=DNS:localhost,IP:127.0.0.1,IP:{ip}",
        ], check=True, capture_output=True)
    return cert, key


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=5173)
    p.add_argument("--https", action="store_true")
    args = p.parse_args()

    ip = lan_ip()
    scheme = "https" if args.https else "http"
    httpd = http.server.ThreadingHTTPServer(("0.0.0.0", args.port), Handler)
    httpd.lan_origin = f"{scheme}://{ip}:{args.port}"
    if args.https:
        cert, key = ensure_cert(ip)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)

    print(f"Pulso corriendo:\n  En esta compu: {scheme}://localhost:{args.port}\n  En la red:     {httpd.lan_origin}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
