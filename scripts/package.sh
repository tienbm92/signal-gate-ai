#!/bin/bash
# Package as VSIX
set -e

echo "📦 Signal Gate AI — Package VSIX"
echo "================================="

# Check vsce
if ! command -v vsce &> /dev/null; then
    echo "⚠️  vsce not found. Installing..."
    npm install -g @vscode/vsce
fi

# Build first
echo "🏗️ Building..."
npm run compile

# Package
echo "📦 Packaging..."
vsce package --no-dependencies

echo ""
echo "✅ VSIX package created!"
ls -la *.vsix
echo ""
echo "Install with:"
echo "  code --install-extension signal-gate-ai-*.vsix"
