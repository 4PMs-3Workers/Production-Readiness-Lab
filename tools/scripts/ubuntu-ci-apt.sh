# Source only in a dedicated install step. Playwright invokes apt-get via
# sudo internally, so a caller's APT_CONFIG environment variable can be lost.
if [[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]]; then
  ubuntu_sources=/etc/apt/sources.list.d/ubuntu.sources
  if [[ ! -s $ubuntu_sources ]]; then
    ubuntu_sources=/etc/apt/sources.list
  fi
  if [[ ! -s $ubuntu_sources ]] || ! grep -Eq '^(URIs:|deb[[:space:]])' "$ubuntu_sources"; then
    echo "Missing Ubuntu archive sources on hosted runner" >&2
    exit 1
  fi
  # Leave the runner's signed archive definitions and keyrings intact.
  apt_override=$(sudo mktemp /etc/apt/apt.conf.d/99prlXXXXXXXX)
  trap 'sudo rm -f -- "$apt_override"' EXIT
  sudo tee "$apt_override" >/dev/null <<EOF
Dir::Etc::sourcelist "$ubuntu_sources";
Dir::Etc::sourceparts "-";
APT::Get::List-Cleanup "false";
EOF
fi
