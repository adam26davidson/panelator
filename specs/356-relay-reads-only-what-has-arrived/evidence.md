# Evidence for spec 356: what skips up frames

Collected 2026-12-20 by the spec stage of issue #875. No board was flashed:
the figures are from results the `hil` workflow had already stored.

## 1. The board's runs

The `hil-result` artifacts of 316 runs of `hil.yml` that ended in success or
failure, 48063499208 to 50633191399 (2026-12-08 to 2026-12-20).

`relay-traffic`: 270 passed, 8 failed, 6 were skipped, and 32 results do not
have the test. The failures:

| Runs | Failure |
| --- | --- |
| 48302786160, 48408162451 (the issue's) | `tx` rose by 17, at least 18 |
| 49173978047 (spec 276's) | `rx` rose by 66, `tx` by 13 |
| 48392728163, 48397270989, 48404566103, 48420833555 | no window with `net=up` |
| 48445992790 | rendering |

**By the window's place after a connect.** Every two consecutive status lines
of one connection with up traffic that the stored logs hold. *Short* is below
`relay-traffic`'s least.

| Window | Count | With a skipped frame | Short |
| --- | --- | --- | --- |
| first after a connect | 172 | 9 (5%) | 1 |
| second (the one `relay-traffic` judges first) | 155 | 11 (7%) | 2 |
| all but the first | 1399 | 122 (9%) | 13 |

The stored log is cut to its end, so newer runs, whose suites are longer, give
few windows.

**By the link.** `spike-load` reports `tx` over about 121 s in every result,
and 5 frames a second are due. The 94 results that also carry spec 276's
`link`:

| Share of bytes retransmitted over the run | Runs | Lost over 1% of the up frames | Mean loss |
| --- | --- | --- | --- |
| under 0.1% | 28 | 2 | 0.1% |
| 0.1% to 0.3% | 40 | 1 | 0.2% |
| 0.3% to 0.6% | 18 | 2 | 0.4% |
| 0.6% to 2% | 7 | 4 | 1.8% |
| over 2% | 1 | 1 | 6.1% |

`relay-traffic` ran in all 94 and failed in none.

**The failing run**, 48408162451, its three windows after the connect:
`tx` +20, +17; `tx_skipped` +5, +9; `rx` +87, +115 (the first status line had
`tx=6 tx_skipped=0 rx=25`). Sent and skipped together make 25 or 26 each time,
so the loop ran and kept the grid, and was held for over 200 ms again and
again. The stub's count of frames received rose by 3 or 4 a second throughout.

## 2. ESP-IDF v5.5.6, by reading

In `components/tcp_transport` of the image `espressif/idf:v5.5.6`:

- `ssl_read` polls the socket and then calls `esp_tls_conn_read`, which is
  `mbedtls_ssl_read` on a blocking socket. It returns once a whole record is
  in, or after the socket's 10 s receive limit. The poll is satisfied by the
  first byte of a record.
- `ws_read_payload` returns 0 on a time-out and keeps `bytes_remaining`.
- `esp_transport_read_exact_size`, used for headers and control payloads,
  returns -1 on a time-out and drops what it had read.
- `ssl_read` turns mbedTLS's "want read" into 0.

## 3. A model of the loop

Two versions of the loop of `firmware/main/relay.c` against a sender of 1031
bytes 20 times a second, with real TLS. The path between them holds at most
5760 bytes unacknowledged (lwIP's default window), cuts segments of 1440
bytes, and makes a share of them late by 200 ms plus one round trip, in order,
as a retransmission does. `block` reads as the firmware does; `nonblock` takes
only whole records. 25 up frames are due per 5 s (24 in the first). The
columns are the first five 5 s spans.

| Round trip, late | Loop | Sent | Skipped | Received | Longest read | Longest send |
| --- | --- | --- | --- | --- | --- | --- |
| 100 ms, 2% | block | 24 23 25 23 25 | 0 2 0 2 0 | 97 100 100 100 100 | 398 ms | 0.8 ms |
| 100 ms, 2% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 96 100 100 100 100 | 3 ms | 3.0 ms |
| 100 ms, 8% | block | 19 18 22 23 20 | 4 8 3 2 5 | 91 105 101 99 99 | 401 ms | 3.7 ms |
| 100 ms, 8% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 91 105 100 100 99 | 3 ms | 3.3 ms |
| 200 ms, 2% | block | 24 22 25 21 24 | 0 3 0 4 1 | 95 96 104 99 100 | 503 ms | 1.2 ms |
| 200 ms, 2% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 94 99 100 101 100 | 2 ms | 2.6 ms |
| 200 ms, 8% | block | 18 17 19 22 20 | 6 8 6 3 5 | 84 82 86 116 99 | 603 ms | 3.2 ms |
| 200 ms, 8% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 83 82 86 116 99 | 1 ms | 1.6 ms |
| 300 ms, 2% | block | 24 21 15 16 16 | 0 4 10 9 9 | 85 84 82 83 84 | 806 ms | 2.6 ms |
| 300 ms, 2% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 84 84 82 83 84 | 0 ms | 4.7 ms |
| 300 ms, 8% | block | 15 12 13 15 14 | 9 13 11 11 11 | 52 62 59 68 77 | 803 ms | 3.0 ms |
| 300 ms, 8% | nonblock | 24 25 25 25 25 | 0 0 0 0 0 | 51 62 59 68 77 | 1 ms | 3.1 ms |

With no late segment, at round trips of 60 to 400 ms, the blocking read took
up to 153 ms and no frame was skipped in either version. So a long round trip
alone does not explain the failure; late segments do.

**What the model leaves out**: lwIP's send queue, so it cannot show a send that
blocks; the render core; and the WiFi driver. The shares of late segments are
chosen, not measured.

The script, run as `python3 -I sim.py <round trip in ms> <block|nonblock>
<share late>`, with a self-signed `c.pem` and `k.pem` beside it:

```python
# Real TLS through a window-limited link model: the relay's session loop with a blocking record read (as relay.c) or a non-blocking one.
import random
import socket,ssl,threading,time,select,sys,collections
rtt=float(sys.argv[1])/1000; mode=sys.argv[2]; T=26; P=float(sys.argv[3]); random.seed(7); MSS=1440; WND=5760; FR=1031
def pair():
    l=socket.create_server(('127.0.0.1',0)); a=socket.create_connection(l.getsockname()); b,_=l.accept(); l.close()
    for s in(a,b): s.setsockopt(socket.IPPROTO_TCP,socket.TCP_NODELAY,1)
    return a,b
srv,p1=pair(); p2,cli=pair(); stop=False
def down(): # stub -> board: MSS segments, at most WND unacknowledged, Nagle
    last=0; buf=b''; q=collections.deque(); ack=collections.deque(); out=0; p1.setblocking(False)
    while not stop:
        now=time.time()
        try:
            d=p1.recv(65536); buf+=d
        except BlockingIOError: pass
        except OSError: return
        while ack and ack[0][0]<=now: out-=ack.popleft()[1]
        while buf and out<WND:
            n=min(MSS,len(buf),WND-out)
            if n<MSS and out>0: break
            last=max(last,now+rtt/2+((.2+rtt) if random.random()<P else 0)); q.append((last,buf[:n])); ack.append((last+rtt/2,n)); out+=n; buf=buf[n:]
        while q and q[0][0]<=now: p2.sendall(q.popleft()[1])
        time.sleep(.001)
def up():
    q=collections.deque()
    while not stop:
        r,_,_=select.select([p2],[],[],.001); now=time.time()
        if r:
            d=p2.recv(65536)
            if not d: return
            q.append((now+rtt/2,d))
        while q and q[0][0]<=now: p1.sendall(q.popleft()[1])
def server():
    c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain('c.pem','k.pem'); s=c.wrap_socket(srv,server_side=True); t0=time.time(); i=0
    while not stop:
        i+=1; time.sleep(max(0,t0+i*.05-time.time()))
        try: s.sendall(b'x'*FR)
        except OSError: return
for f in(down,up,server): threading.Thread(target=f,daemon=True).start()
c=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); c.check_hostname=False; c.verify_mode=ssl.CERT_NONE
s=c.wrap_socket(cli); t0=time.time(); k=1; tx=sk=rxb=0; sm=rm=0; rows=[]; nxt=5
while time.time()-t0<T:
    if time.time()>=t0+k*.2:
        s.setblocking(True); a=time.time(); s.sendall(b'u'*74); sm=max(sm,time.time()-a); tx+=1
        n=int((time.time()-t0)/.2)+1; sk+=n-k-1; k=n
    w=min(.1,max(.01,t0+k*.2-time.time()))
    if s.pending() or select.select([s],[],[],w)[0]:
        a=time.time(); s.setblocking(mode=='block')
        try: rxb+=len(s.recv(FR))
        except ssl.SSLWantReadError: pass
        rm=max(rm,time.time()-a)
    if time.time()-t0>=nxt: rows.append((tx,sk,rxb//FR)); nxt+=5
stop=True
w=[tuple(b-a for a,b in zip(x,y)) for x,y in zip([(0,0,0)]+rows,rows)]
print(f'rtt={rtt*1000:.0f} late={P:.0%} {mode:8} (tx,skipped,rx) per 5 s: {w} send_max={sm*1000:.1f} ms read_max={rm*1000:.0f} ms',flush=True)
```
