#!/usr/bin/env bash
# Capture the QEMU display through QMP. Usage:
#   vm-screenshot.sh /path/to/qmp.sock /path/to/output.ppm
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

QMP="${1:?Usage: vm-screenshot.sh QMP_SOCKET OUTPUT.ppm}"
OUTPUT="${2:?Usage: vm-screenshot.sh QMP_SOCKET OUTPUT.ppm}"

command -v python3 >/dev/null 2>&1 || die "python3 is required for the QMP client."
[ -S "$QMP" ] || die "QMP socket not found: $QMP (run run-vm.sh with --headless or normally first)."
mkdir -p "$(dirname "$OUTPUT")"

python3 - "$QMP" "$OUTPUT" <<'PY'
import json, socket, sys, time

qmp_path, output = sys.argv[1], sys.argv[2]
sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
sock.settimeout(10)
sock.connect(qmp_path)
stream = sock.makefile("rwb", buffering=0)

def read_message():
    line = stream.readline()
    if not line:
        raise RuntimeError("QMP connection closed")
    return json.loads(line.decode())

greeting = read_message()
if "QMP" not in greeting:
    raise RuntimeError(f"Unexpected QMP greeting: {greeting}")

stream.write((json.dumps({"execute": "qmp_capabilities"}) + "\n").encode())
while True:
    message = read_message()
    if "return" in message:
        break
    if "error" in message:
        raise RuntimeError(message["error"])

stream.write((json.dumps({"execute": "screendump", "arguments": {"filename": output}}) + "\n").encode())
while True:
    message = read_message()
    if "error" in message:
        raise RuntimeError(message["error"])
    if "return" in message:
        break
print(f"wrote {output}")
time.sleep(0.2)
sock.close()
PY

if [ "${OUTPUT##*.}" = "ppm" ] && command -v convert >/dev/null 2>&1; then
  PNG="${OUTPUT%.ppm}.png"
  if convert "$OUTPUT" "$PNG"; then
    info "PNG: $PNG"
  else
    warn "PPM captured but ImageMagick conversion failed: $OUTPUT"
  fi
else
  info "Screenshot written: $OUTPUT (install ImageMagick to convert to PNG)"
fi
