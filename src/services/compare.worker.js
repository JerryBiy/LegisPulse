import diff from 'fast-diff'

// Isolate large or highly divergent documents from the interactive thread.
self.onmessage=({data})=>self.postMessage(diff(data.previous,data.current))
