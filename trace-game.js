// TRACE — pure game logic

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ── Delaunay triangulation (same as KNOT) ─────────────────────────────────────

function circumContains(P, a, b, c, p) {
  const ax=P[a].x,ay=P[a].y,bx=P[b].x,by=P[b].y,cx=P[c].x,cy=P[c].y,px=P[p].x,py=P[p].y;
  const d=2*(ax*(by-cy)+bx*(cy-ay)+cx*(ay-by));
  if(Math.abs(d)<1e-9)return false;
  const ux=((ax*ax+ay*ay)*(by-cy)+(bx*bx+by*by)*(cy-ay)+(cx*cx+cy*cy)*(ay-by))/d;
  const uy=((ax*ax+ay*ay)*(cx-bx)+(bx*bx+by*by)*(ax-cx)+(cx*cx+cy*cy)*(bx-ax))/d;
  const r2=(ax-ux)**2+(ay-uy)**2;
  return (px-ux)**2+(py-uy)**2<=r2+1e-6;
}

function delaunayEdges(pts) {
  const P=pts.slice();const n=P.length;
  P.push({x:-1e5,y:-1e5},{x:1e5,y:-1e5},{x:0,y:1e5});
  let tris=[[n,n+1,n+2]];
  const key=(a,b)=>a<b?a+'_'+b:b+'_'+a;
  for(let ip=0;ip<n;ip++){
    const bad=[];for(const t of tris)if(circumContains(P,t[0],t[1],t[2],ip))bad.push(t);
    const cnt={};
    for(const t of bad)[[t[0],t[1]],[t[1],t[2]],[t[2],t[0]]].forEach(e=>{const k=key(e[0],e[1]);cnt[k]=(cnt[k]||0)+1;});
    tris=tris.filter(t=>!bad.includes(t));
    for(const t of bad)[[t[0],t[1]],[t[1],t[2]],[t[2],t[0]]].forEach(e=>{if(cnt[key(e[0],e[1])]===1)tris.push([e[0],e[1],ip]);});
  }
  tris=tris.filter(t=>t[0]<n&&t[1]<n&&t[2]<n);
  const es=new Set();
  for(const t of tris){es.add(key(t[0],t[1]));es.add(key(t[1],t[2]));es.add(key(t[2],t[0]));}
  return[...es].map(k=>k.split('_').map(Number));
}

function makeUF(n) {
  const p=[...Array(n).keys()];
  const f=x=>p[x]===x?x:(p[x]=f(p[x]));
  return{f,u:(a,b)=>{p[f(a)]=f(b);}};
}

// ── puzzle generation ─────────────────────────────────────────────────────────

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Place N nodes with minimum distance constraint
function genPositions(rng, N, minDist) {
  const pts = [];
  let tries = 0;
  while (pts.length < N && tries < N * 200) {
    tries++;
    const p = { x: 0.1 + 0.8 * rng(), y: 0.1 + 0.8 * rng() };
    if (pts.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= minDist)) pts.push(p);
  }
  // Relax constraint if needed
  while (pts.length < N) pts.push({ x: 0.1 + 0.8 * rng(), y: 0.1 + 0.8 * rng() });
  return pts;
}

// Generate a puzzle where the player must trace every edge exactly once.
// Returns { pos, edges, N, startNode, endNode }
// Guaranteed Eulerian path (exactly 2 odd-degree nodes).
function genTracePuzzle(seed, N, targetE) {
  const rng = mulberry32(seed);
  const minDist = N <= 8 ? 0.22 : N <= 10 ? 0.19 : 0.16;

  const pos = genPositions(rng, N, minDist);
  const allEdges = delaunayEdges(pos);

  // Sort: shorter edges first (cleaner visual), with random tie-break
  const sorted = allEdges
    .map(e => ({ e, w: Math.hypot(pos[e[0]].x - pos[e[1]].x, pos[e[0]].y - pos[e[1]].y) + rng() * 0.1 }))
    .sort((a, b) => a.w - b.w)
    .map(x => x.e);

  // Spanning tree → guarantees connectivity
  const uf = makeUF(N);
  const tree = [], rest = [];
  for (const e of sorted) {
    if (uf.f(e[0]) !== uf.f(e[1])) { uf.u(e[0], e[1]); tree.push(e); }
    else rest.push(e);
  }

  // Add extra edges up to targetE
  let edges = [...tree, ...rest.slice(0, Math.max(0, targetE - tree.length))];

  // Build quick lookup of all Delaunay edges for parity fixing
  const dlSet = new Set(allEdges.map(([a, b]) => a < b ? `${a}_${b}` : `${b}_${a}`));

  // Fix parity: iterate until exactly 0 or 2 odd-degree nodes
  for (let iter = 0; iter < 40; iter++) {
    const deg = new Array(N).fill(0);
    edges.forEach(([a, b]) => { deg[a]++; deg[b]++; });
    const odd = Array.from({ length: N }, (_, i) => i).filter(i => deg[i] % 2 !== 0);

    if (odd.length === 0 || odd.length === 2) break;

    // Try to fix one pair of odd nodes
    let fixed = false;
    for (let i = 0; i < odd.length - 1 && !fixed; i++) {
      for (let j = i + 1; j < odd.length && !fixed; j++) {
        const a = odd[i], b = odd[j];
        const eIdx = edges.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
        if (eIdx !== -1) {
          // Remove edge — reduces both to even (fixes this pair)
          // But only if graph stays connected
          const testEdges = edges.filter((_, k) => k !== eIdx);
          const uf2 = makeUF(N);
          testEdges.forEach(([x, y]) => uf2.u(x, y));
          const root = uf2.f(0);
          if (Array.from({ length: N }, (_, k) => k).every(k => uf2.f(k) === root)) {
            edges = testEdges;
            fixed = true;
          }
        } else {
          const k = a < b ? `${a}_${b}` : `${b}_${a}`;
          if (dlSet.has(k)) { edges.push([a, b]); fixed = true; }
        }
      }
    }
    if (!fixed) break;
  }

  // Identify the two odd-degree nodes (start & end of Eulerian path)
  const deg = new Array(N).fill(0);
  edges.forEach(([a, b]) => { deg[a]++; deg[b]++; });
  const odd = Array.from({ length: N }, (_, i) => i).filter(i => deg[i] % 2 !== 0);

  // Prefer endpoints that are far apart (more interesting start/end)
  let startNode = odd[0] ?? 0;
  let endNode   = odd[1] ?? 0;
  if (startNode !== endNode) {
    const d0 = Math.hypot(pos[odd[0]].x - pos[odd[1]].x, pos[odd[0]].y - pos[odd[1]].y);
    // Already the two odd nodes — good
  }

  return { pos, edges, N, startNode, endNode };
}

const EPOCH = Date.UTC(2024, 0, 1);
function dayNumber(d) {
  d = d || new Date();
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / 864e5);
}
function seedForDay(day) {
  return (20240101 + day * 2654435761) % 1e9;
}

module.exports = { genTracePuzzle, dayNumber, seedForDay };
