"""Prepare the headless client configuration and check the approved Prism player."""

import hashlib
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
from xml.etree import ElementTree


def write_mdm():
    settings = {
        "auth_client_id": os.environ["WARP_CLIENT_ID"],
        "auth_client_secret": os.environ["WARP_CLIENT_SECRET"],
        "organization": os.environ["WARP_ORGANIZATION"],
        "service_mode": "warp",
        "auto_connect": 1,
        "onboarding": False,
    }
    if not all(settings[key] for key in ("auth_client_id", "auth_client_secret", "organization")):
        raise ValueError("Missing enrollment setting")
    # The Linux client expects the dict fragment shown in the headless deployment guide.
    root = ElementTree.fromstring(plistlib.dumps(settings))
    with Path("/var/lib/cloudflare-warp/mdm.xml").open("r+b") as mdm:
        mdm.write(ElementTree.tostring(root.find("dict"), encoding="utf-8"))
        mdm.truncate()


def verify_player():
    origin = os.environ["OPENGAME_PRISM_INTERNAL_ORIGIN"]
    url = os.environ["OPENGAME_PRISM_PLAYER_URL"]
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+", origin):
        raise ValueError("Invalid file origin")
    match = re.fullmatch(re.escape(origin) + r"/files/([0-9a-f]{64})", url)
    if not match:
        raise ValueError("Invalid player URL")
    with tempfile.NamedTemporaryFile() as response:
        status = subprocess.check_output([
            "curl", "--disable", "--silent", "--fail", "--proto", "=https", "--noproxy", "*",
            "--connect-timeout", "10", "--max-time", "60", "--max-filesize", str(50 * 1024 * 1024),
            "--output", response.name, "--write-out", "%{http_code}", "--", url,
        ], stderr=subprocess.DEVNULL)
        if status != b"200" or hashlib.file_digest(response, "sha256").hexdigest() != match[1]:
            raise ValueError("Player verification failed")


if __name__ == "__main__":
    try:
        {"mdm": write_mdm, "player": verify_player}[sys.argv[1]]()
    except (KeyError, ValueError, OSError, subprocess.SubprocessError, ElementTree.ParseError):
        sys.exit("Check the protected settings and connectivity for this step.")
