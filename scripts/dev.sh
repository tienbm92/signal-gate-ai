#!/bin/bash
# Dev mode — compile & launch Extension Development Host
set -e

echo "🔧 Signal Gate AI — Dev Mode"
echo "=========================="

# Compile TypeScript
echo "📦 Compiling..."
npm run compile

echo ""
echo "✅ Build successful!"
echo ""
echo "Next steps:"
echo "  1. Press F5 in VS Code to launch Extension Development Host"
echo "  2. In the new window, open Chat (Ctrl+Shift+I)"
echo "  3. Type: @signal-gate /status"
echo ""
echo "Or use watch mode:"
echo "  npm run watch"
