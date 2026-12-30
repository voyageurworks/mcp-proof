# Terminal demo: mcp-proof with the stand-in client on a healthy server, then a broken one.
Output docs/demo/demo.gif

Require node

Set Shell "bash"
Set Width 1000
Set Height 560
Set FontSize 18
Set TypingSpeed 25ms

Hide
Type "clear"
Enter
Show

Type "node dist/main.js run --client standin -- node docs/demo/healthy-server.js"
Sleep 400ms
Enter
Sleep 7s

Type "node dist/main.js run --client standin --show-stderr -- node docs/demo/missing-key-server.js"
Sleep 400ms
Enter
Sleep 9s
