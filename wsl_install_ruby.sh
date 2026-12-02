#!/bin/bash
set -e

# Ensure clean environment
export PATH="$HOME/.rbenv/bin:$PATH"

if ! command -v rbenv &> /dev/null; then
    echo "rbenv not found, attempting to fix PATH..."
    export PATH="$HOME/.rbenv/bin:$PATH"
fi

# Init rbenv
eval "$(rbenv init -)"

echo "Installing Ruby 3.4.13..."
# Skip if already installed
if rbenv versions | grep -q "3.4.13"; then
    echo "Ruby 3.4.13 is already installed."
else
    # An existing ruby-build only knows the Ruby versions released before it was cloned. Update it only
    # when it lacks 3.4.13, and if it cannot fast-forward, warn and let rbenv install report the problem.
    if ! rbenv install --list-all 2>/dev/null | grep -qx "3.4.13" && [ -d "$HOME/.rbenv/plugins/ruby-build/.git" ]; then
        git -C "$HOME/.rbenv/plugins/ruby-build" pull --ff-only || echo "WARNING: could not update ruby-build; trying the install anyway"
    fi
    rbenv install 3.4.13
fi

rbenv global 3.4.13
echo "Done. Ruby version:"
ruby -v
