#!/bin/bash
# Build for production
set -e

echo "🏗️ Signal Gate AI — Build"
echo "========================"

# Clean
echo "🧹 Cleaning dist/..."
rm -rf dist/

# Type check
echo "🔍 Type checking..."
npx tsc --noEmit

# Compile
echo "📦 Compiling..."
npm run compile

echo ""
echo "✅ Build successful! Output in dist/"
echo "   Files: $(find dist -name '*.js' | wc -l | tr -d ' ') JS files"
echo "   Size:  $(du -sh dist/ | cut -f1)"
