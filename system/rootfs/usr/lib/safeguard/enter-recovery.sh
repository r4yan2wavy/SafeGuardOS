#!/bin/sh
# Enter the one-time parent-password recovery session.
#
# This runs only when the kernel command line contains safeguard.recovery=1,
# which a parent can add temporarily at the GRUB editor. It unlocks the setup
# account and autologins it into the recovery wizard for this boot. The wizard
# can only reset the parent password with the one-time recovery code; setup
# methods that create accounts are disabled once setup is complete. After a
# successful reset, policyd removes this drop-in and re-locks the setup account.
set -eu

getent passwd safeguard-setup >/dev/null 2>&1 || {
  echo "safeguard recovery: setup account is missing" >&2
  exit 1
}

usermod -U safeguard-setup

install -d -m 0755 /etc/lightdm/lightdm.conf.d
cat > /etc/lightdm/lightdm.conf.d/99-safeguard-recovery.conf <<'EOF'
# Temporary SafeguardOS recovery autologin. Removed after a successful reset.
[Seat:*]
autologin-user=safeguard-setup
autologin-user-timeout=0
autologin-session=safeguard-setup
EOF
chmod 0644 /etc/lightdm/lightdm.conf.d/99-safeguard-recovery.conf
