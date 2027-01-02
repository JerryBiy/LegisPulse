"""Build-time provisioning. Every runtime dependency and model file is pinned."""
from hashlib import file_digest
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
FOLDER = ROOT / "data" / "cloud"
PACKAGES = FOLDER / "packages"
MODEL = "csukuangfj/sherpa-onnx-zipformer-small-en-2023-06-26"
REVISION = "e8add5377a6cb7b629b5a0e08d6afe7a73442814"
FILES = {
    "encoder-epoch-99-avg-1.int8.onnx": "3a6ac78a31cc2c60ca8c1e2e2f43c878fbbcaf051ada4900e0a42ef8ba53d375",
    "decoder-epoch-99-avg-1.int8.onnx": "f462ab9189ba6f9b2658774e6bf3d651913de54a3833655dc5e093e2f5e4c2b6",
    "joiner-epoch-99-avg-1.int8.onnx": "6b183b6ec656e4d3ca6b86d0aeca992dac14df80aae6b416d7c068d0ff2bd4d7",
    "tokens.txt": "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb",
    "test_wavs/0.wav": "6bc58a4efdf20daac252b6b1502632601a71efe0308f6757dc1eda34891a7e4f",
}


def verified(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest() == digest


def download(name, digest):
    dest = FOLDER / name
    if verified(dest, digest):
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    temp = dest.with_suffix(".part")
    with urlopen(f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}", timeout=45) as response:
        with temp.open("wb") as out:
            while chunk := response.read(262144):
                if out.tell() + len(chunk) > 30000000:
                    raise ValueError("speech asset too large")
                out.write(chunk)
    if not verified(temp, digest):
        raise ValueError(f"Checksum mismatch for {name}")
    temp.replace(dest)


def main():
    subprocess.run([sys.executable, "-m", "pip", "--isolated", "install", "--target", str(PACKAGES),
                    "--upgrade", "--require-hashes", "--only-binary=:all:", "--no-compile",
                    "--disable-pip-version-check", "-r", str(ROOT / "requirements-cloud.txt")], check=True)
    for name, digest in FILES.items():
        for attempt in range(3):
            try:
                download(name, digest)
                break
            except (TimeoutError, OSError):
                if attempt == 2:
                    raise
    print("Cloud speech dependencies and model verified")


if __name__ == "__main__":
    main()
