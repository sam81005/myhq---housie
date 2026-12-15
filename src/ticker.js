// A clock in a Web Worker: browsers slow down timers in background tabs (to once a minute after
// a few minutes), but not in workers, so auto-call keeps its pace while the host shares another window.
setInterval(() => postMessage(Date.now()), 250)
