import '@testing-library/jest-dom/vitest'

// jsdom provides the Blob byte readers but lacks the streaming reader.
if (!Blob.prototype.stream) {
  Blob.prototype.stream = function () {
    let offset = 0
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull: async (controller) => {
        if (offset >= this.size) {
          controller.close()
          return
        }
        const chunk = this.slice(offset, offset + 65_536)
        offset += chunk.size
        controller.enqueue(new Uint8Array(await chunk.arrayBuffer()))
      },
    })
  }
}

// jsdom lays nothing out, so it has no scrolling into view either. Tests
// in the Node environment have no elements at all.
if (typeof Element !== 'undefined')
  Element.prototype.scrollIntoView ??= function () {}
