#!/usr/bin/env sh
# Platform acceptance run on a Linux ARM64 host (DGX Spark) over SSH, authorized by the operator on 2026-12-01.
#   sh scripts/spark-acceptance.sh <ssh-host> [tarball]
# Copies the Linux ARM64 build into ~/fm1box-acceptance/<version> on the host, runs the built-in headless
# self-test under Xvfb, and copies the report back to tests/results/spark-self-test.json.
# Nothing is installed system-wide; the user's existing services are not touched.
set -eu
HOST="${1:?usage: spark-acceptance.sh <ssh-host> [tarball]}"
SYSTEM="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
TARBALL="${2:-$(ls "$SYSTEM"/distribution/artifacts/FM1box-*-linux-arm64.tar.gz | tail -n 1)}"
NAME="$(basename "$TARBALL" .tar.gz)"
SSH="ssh -o BatchMode=yes -o ConnectTimeout=10 -o HostKeyAlgorithms=rsa-sha2-512,rsa-sha2-256 -o StrictHostKeyChecking=yes"
SCP="scp -q -o BatchMode=yes -o HostKeyAlgorithms=rsa-sha2-512,rsa-sha2-256 -o StrictHostKeyChecking=yes"

echo "spark: uploading $(basename "$TARBALL")"
$SSH "$HOST" "mkdir -p ~/fm1box-acceptance"
$SCP "$TARBALL" "$HOST:fm1box-acceptance/$NAME.tar.gz"
echo "spark: running the self-test"
$SSH "$HOST" "set -e; cd ~/fm1box-acceptance; rm -rf '$NAME'; mkdir '$NAME'; tar -xzf '$NAME.tar.gz' -C '$NAME' --strip-components=1; cd '$NAME';
  chmod +x fbox chrome_crashpad_handler 2>/dev/null || true; chmod +x chrome-sandbox 2>/dev/null || true;
  uname -m > host.txt; . /etc/os-release; echo \"\$PRETTY_NAME\" >> host.txt; nproc >> host.txt;
  export FM1BOX_USER_DATA=\"\$PWD/userdata\" FM1BOX_WORKSPACE=\"\$PWD/workspace\";
  # 1st attempt: with the Chromium OS sandbox (the default the product ships with)
  if xvfb-run -a -s '-screen 0 1600x1000x24' timeout 300 ./fbox --self-test=\"\$PWD/report.json\" > run.log 2>&1; then echo sandbox=on > mode.txt;
  else echo \"exit=\$?\" > first-attempt.txt; tail -n 40 run.log > first-attempt.log;
    # Documented in docs/setup.md: the launcher tells users to run the one-time sudo fix. For an unattended
    # acceptance run without root, retry unsandboxed and record that it happened (mode.txt).
    # 2nd attempt only if the OS refused the sandbox (Ubuntu 24.04 restricts unprivileged user namespaces)
    if grep -qiE 'sandbox|namespace' run.log; then echo sandbox=off-retry > mode.txt;
      xvfb-run -a -s '-screen 0 1600x1000x24' timeout 300 ./fbox --no-sandbox --self-test=\"\$PWD/report.json\" > run.log 2>&1 || true; fi; fi"
mkdir -p "$SYSTEM/tests/results"
$SCP "$HOST:fm1box-acceptance/$NAME/report.json" "$SYSTEM/tests/results/spark-self-test.json" || echo "spark: no report produced"
for f in run.log host.txt mode.txt first-attempt.txt first-attempt.log; do
  $SCP "$HOST:fm1box-acceptance/$NAME/$f" "$SYSTEM/tests/results/spark-$f" 2>/dev/null || true
done
echo "spark: done → tests/results/spark-self-test.json"
