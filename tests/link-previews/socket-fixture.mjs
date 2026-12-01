// Replaces only the Worker socket module in the test. DNS validation, HTTP
// framing, redirect policy, metadata parsing and routes are the built code.
export function connect({hostname,port},{secureTransport}) {
 let expectedServerHostname
 const dial = fetch('https://sockets.link-fixture.example/dial', {
  method:'POST',body:JSON.stringify({hostname,port,secureTransport}),
 })
 let response
 const socket = {
  opened:dial.then(result => {
   if (!result.ok) throw Error('Socket fixture refused the dial')
  }),
  closed:Promise.resolve(),
  async close() {},
  startTls(options) {
   expectedServerHostname = options.expectedServerHostname
   return socket
  },
  writable:new WritableStream({
   async write(value) {
    response = await fetch('https://sockets.link-fixture.example/request', {
     method:'POST',body:JSON.stringify({
      hostname,expectedServerHostname,request:new TextDecoder().decode(value),
     }),
    })
   },
  }),
  readable:new ReadableStream({
   async pull(controller) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    // Include a split HTTP line regardless of how the fixture body was read.
    controller.enqueue(bytes.subarray(0,11))
    controller.enqueue(bytes.subarray(11))
    controller.close()
   },
  },{highWaterMark:0}),
 }
 return socket
}
