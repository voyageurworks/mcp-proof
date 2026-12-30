# Terminal demo: mcp-proof with the stand-in client on a healthy server, then a broken one.
# Recorded by hand with vhs (needs ttyd and ffmpeg) from the repository root after `pnpm build`: vhs docs/demo/demo.tape
Output docs/demo/demo.gif

Require node

Set Shell "bash"
Set Width 1100
Set Height 680
Set FontSize 16
Set TypingSpeed 25ms

Hide
Type `alias mcp-proof="node $PWD/dist/main.js"; cd docs/demo; clear`
Enter
Show

Type "mcp-proof run --client standin -- node healthy-server.js"
Sleep 400ms
Enter
Sleep 7s

Type "clear"
Enter
Type "mcp-proof run --client standin --show-stderr -- node missing-key-server.js"
Sleep 400ms
Enter
Sleep 9s
