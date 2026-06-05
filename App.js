import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, Dimensions, PanResponder,
  TouchableOpacity, Share, StatusBar, Modal, ScrollView, Animated,
} from 'react-native';
import Svg, { Line, Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { useFonts } from 'expo-font';
import { Syne_800ExtraBold } from '@expo-google-fonts/syne';
import { DMMono_400Regular, DMMono_500Medium } from '@expo-google-fonts/dm-mono';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { genTracePuzzle, dayNumber, seedForDay } from './trace-game';

// ── constants ──────────────────────────────────────────────────────────────────

const C = {
  bg: '#0a0e1a', ink: '#ede6d8', dim: '#7e8499', line: '#1d2438',
  calm: '#5fd6b4', tense: '#e8806a', glow: '#ffd98a',
  accent: '#c47ef0',   // TRACE violet
  accentLo: 'rgba(196,126,240,0.15)',
};

const DAILY_CFG = [
  { N: 7,  E: 9  }, // Sun — easy
  { N: 8,  E: 11 }, // Mon
  { N: 9,  E: 12 }, // Tue
  { N: 9,  E: 13 }, // Wed
  { N: 10, E: 14 }, // Thu
  { N: 10, E: 15 }, // Fri
  { N: 8,  E: 12 }, // Sat
];

const PRACTICE_CFG = {
  Easy:   { N: 7,  E: 9  },
  Normal: { N: 9,  E: 13 },
  Hard:   { N: 11, E: 17 },
};

const EPOCH   = Date.UTC(2024, 0, 1);
const W       = Dimensions.get('window').width;
const SIZE    = Math.min(W - 28, 440);
const PAD     = 34;
const toPx    = (v) => PAD + v * (SIZE - 2 * PAD);
const NODE_R  = 10;
const SNAP_SQ = (NODE_R * 3.8) ** 2;

const DOW = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
const MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const fmtDate   = (d) => { const dt=new Date(EPOCH+d*86400000); return`${DOW[dt.getUTCDay()]} ${String(dt.getUTCDate()).padStart(2,'0')} ${MON[dt.getUTCMonth()]}`; };
const dowForDay = (d) => new Date(EPOCH+d*86400000).getUTCDay();
const fmt  = (s) => `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
const fmt3 = (s) => `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor((s%3600)/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;

// ── App ────────────────────────────────────────────────────────────────────────

export default function App() {
  const [fontsLoaded] = useFonts({ Syne_800ExtraBold, DMMono_400Regular, DMMono_500Medium });
  const day = dayNumber();

  const [extra,       setExtra]       = useState(0);
  const [difficulty,  setDifficulty]  = useState('Normal');
  const [archiveDay,  setArchiveDay]  = useState(null);
  const [started,     setStarted]     = useState(false);
  const [solved,      setSolved]      = useState(false);
  const [elapsed,     setElapsed]     = useState(0);
  const [streak,      setStreak]      = useState(0);
  const [doneToday,   setDoneToday]   = useState(false);
  const [solves,      setSolves]      = useState({});
  const [showHelp,    setShowHelp]    = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [timeToNext,  setTimeToNext]  = useState('');
  const [, forceUpdate]               = useState(0);
  const rerender = () => forceUpdate(x => x + 1);

  // game refs
  const puzzleRef      = useRef(null);
  const pathRef        = useRef([]);        // [nodeIdx, ...] — trace history
  const usedEdgesRef   = useRef(new Set()); // Set of edge indices
  const currentNodeRef = useRef(-1);
  const lastSnapRef    = useRef(-1);
  const solveAnim      = useRef(new Animated.Value(0)).current;

  // control refs
  const startedRef    = useRef(false);
  const solvedRef     = useRef(false);
  const extraRef      = useRef(0);
  const archiveDayRef = useRef(null);
  const timerRef      = useRef(null);
  const t0Ref         = useRef(0);

  useEffect(() => () => clearInterval(timerRef.current), []);
  useEffect(() => { startedRef.current    = started;    }, [started]);
  useEffect(() => { solvedRef.current     = solved;     }, [solved]);
  useEffect(() => { extraRef.current      = extra;      }, [extra]);
  useEffect(() => { archiveDayRef.current = archiveDay; }, [archiveDay]);

  // ── puzzle loading ─────────────────────────────────────────────────────────

  const loadPuzzle = useCallback((targetDay = null) => {
    let cfg, seed;
    if (targetDay !== null) {
      cfg  = DAILY_CFG[dowForDay(targetDay)];
      seed = seedForDay(targetDay);
    } else if (extra === 0) {
      cfg  = DAILY_CFG[new Date().getUTCDay()];
      seed = seedForDay(day);
    } else {
      cfg  = PRACTICE_CFG[difficulty];
      seed = (seedForDay(day) + extra * 40503) % 1e9;
    }

    const puzzle = genTracePuzzle(seed, cfg.N, cfg.E);
    puzzleRef.current    = puzzle;
    pathRef.current      = [];
    usedEdgesRef.current = new Set();
    currentNodeRef.current = -1;
    lastSnapRef.current    = -1;

    solveAnim.setValue(0);
    setStarted(false); setSolved(false); setElapsed(0);
    clearInterval(timerRef.current);
    rerender();
  }, [day, extra, difficulty]);

  useEffect(() => { if (archiveDay === null) loadPuzzle(null); }, [loadPuzzle]);

  // ── persist / restore ──────────────────────────────────────────────────────

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem('trace:state');
        if (raw) {
          const st = JSON.parse(raw);
          setStreak(st.streak || 0);
          setSolves(st.solves || {});
          if (st.lastDay === day) setDoneToday(true);
        }
      } catch (e) {}
    })();
  }, [day]);

  // ── countdown ─────────────────────────────────────────────────────────────

  const locked = doneToday && extra === 0 && archiveDay === null;
  useEffect(() => {
    if (!locked) { setTimeToNext(''); return; }
    const tick = () => {
      const now  = new Date();
      const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      setTimeToNext(fmt3(Math.max(0, Math.floor((next - Date.now()) / 1000))));
    };
    tick(); const id = setInterval(tick, 1000); return () => clearInterval(id);
  }, [locked]);

  // ── timer ──────────────────────────────────────────────────────────────────

  const startTimer = () => {
    setStarted(true); t0Ref.current = Date.now();
    timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now()-t0Ref.current)/1000)), 250);
  };

  // ── win ────────────────────────────────────────────────────────────────────

  const win = async () => {
    const finalElapsed = Math.floor((Date.now() - t0Ref.current) / 1000);
    const edges = puzzleRef.current.edges.length;
    setSolved(true); solvedRef.current = true;
    clearInterval(timerRef.current); setElapsed(finalElapsed);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Animated.sequence([
      Animated.timing(solveAnim, { toValue: 1, duration: 180, useNativeDriver: false }),
      Animated.timing(solveAnim, { toValue: 0, duration: 400, useNativeDriver: false }),
    ]).start();

    if (extraRef.current !== 0) return;
    const label = `${puzzleRef.current.N} nodes · ${edges} edges`;

    if (archiveDayRef.current !== null) {
      try {
        const raw = await AsyncStorage.getItem('trace:state');
        const st  = raw ? JSON.parse(raw) : {};
        const ns  = { ...(st.solves||{}), [archiveDayRef.current]: { time: finalElapsed, label } };
        await AsyncStorage.setItem('trace:state', JSON.stringify({ ...st, solves: ns }));
        setSolves(ns);
      } catch (e) {} return;
    }
    try {
      const raw = await AsyncStorage.getItem('trace:state');
      const st  = raw ? JSON.parse(raw) : {};
      let ns = 1;
      if (st.lastDay === day) ns = st.streak;
      else if (st.lastDay === day-1) ns = (st.streak||0)+1;
      const newSolves = { ...(st.solves||{}), [day]: { time: finalElapsed, label } };
      setStreak(ns); setDoneToday(true); setSolves(newSolves);
      await AsyncStorage.setItem('trace:state', JSON.stringify({ streak: ns, lastDay: day, solves: newSolves }));
    } catch (e) {}
  };

  // ── trace helpers ──────────────────────────────────────────────────────────

  const resetTrace = () => {
    pathRef.current      = [];
    usedEdgesRef.current = new Set();
    currentNodeRef.current = -1;
    lastSnapRef.current    = -1;
    rerender();
  };

  const findNearNode = (lx, ly) => {
    const p = puzzleRef.current;
    if (!p) return -1;
    let best = -1, bestD = SNAP_SQ;
    p.pos.forEach(({ x, y }, i) => {
      const dx = toPx(x) - lx, dy = toPx(y) - ly;
      const d  = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  };

  const extendTrace = (toNode, edgeIdx) => {
    pathRef.current.push(toNode);
    usedEdgesRef.current.add(edgeIdx);
    currentNodeRef.current = toNode;
    lastSnapRef.current    = toNode;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (usedEdgesRef.current.size === puzzleRef.current.edges.length) {
      rerender();
      setTimeout(win, 80);
    } else {
      rerender();
    }
  };

  const isValidStart = (node) => {
    const p = puzzleRef.current;
    return node === p.startNode || node === p.endNode;
  };

  // ── pan responder ─────────────────────────────────────────────────────────

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder:  () => true,

      onPanResponderGrant: (evt) => {
        if (solvedRef.current) return;
        const { locationX: lx, locationY: ly } = evt.nativeEvent;
        const node = findNearNode(lx, ly);
        if (node === -1) return;

        // Start from an endpoint (odd-degree node)
        if (isValidStart(node)) {
          pathRef.current      = [node];
          usedEdgesRef.current = new Set();
          currentNodeRef.current = node;
          lastSnapRef.current    = node;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          if (!startedRef.current) { startedRef.current = true; startTimer(); }
          rerender();
        }
      },

      onPanResponderMove: (evt) => {
        if (solvedRef.current) return;
        const cn = currentNodeRef.current;
        if (cn === -1) return;

        const { locationX: lx, locationY: ly } = evt.nativeEvent;
        const node = findNearNode(lx, ly);

        if (node === -1 || node === lastSnapRef.current) return;
        lastSnapRef.current = node;

        // Find an unused edge between cn and node
        const p = puzzleRef.current;
        const edgeIdx = p.edges.findIndex((e, i) =>
          !usedEdgesRef.current.has(i) &&
          ((e[0] === cn && e[1] === node) || (e[1] === cn && e[0] === node))
        );

        if (edgeIdx !== -1) extendTrace(node, edgeIdx);
      },

      onPanResponderRelease: () => {
        lastSnapRef.current = currentNodeRef.current;
      },
    })
  ).current;

  // ── archive & share ───────────────────────────────────────────────────────

  const openArchiveDay = (d) => {
    archiveDayRef.current = d; extraRef.current = 0;
    setArchiveDay(d); setExtra(0); setShowArchive(false); loadPuzzle(d);
  };
  const returnToToday = () => { archiveDayRef.current = null; setArchiveDay(null); };

  const onShare = () => {
    const p = puzzleRef.current;
    Share.share({
      message: `TRACE #${day} ✏️\n${fmt(elapsed)} · ${p.N} nodes · ${p.edges.length} edges · ${streak}-day streak`,
    });
  };

  // ── derived state ─────────────────────────────────────────────────────────

  if (!fontsLoaded) return <View style={styles.root} />;

  const puzzle    = puzzleRef.current;
  const path      = pathRef.current;
  const usedEdges = usedEdgesRef.current;
  const cn        = currentNodeRef.current;
  const isArchive = archiveDay !== null;
  const totalE    = puzzle?.edges.length ?? 0;
  const usedE     = usedEdges.size;

  // Stuck = started, not solved, no valid moves from current node
  const isStuck = cn !== -1 && !solved && puzzle &&
    !puzzle.edges.some((e, i) => !usedEdges.has(i) && (e[0]===cn||e[1]===cn));

  const nodeGlow = solveAnim.interpolate({ inputRange: [0,1], outputRange: [NODE_R, NODE_R * 2] });

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <View style={styles.app}>

        <Text style={styles.title}>TRACE</Text>

        {isArchive ? (
          <View style={styles.archiveBanner}>
            <Text style={styles.archiveBannerTxt}>ARCHIVE · #{archiveDay} · {fmtDate(archiveDay)}</Text>
            <TouchableOpacity onPress={returnToToday}><Text style={styles.archiveBannerBack}>← TODAY</Text></TouchableOpacity>
          </View>
        ) : extra > 0 ? (
          <Text style={styles.sub}>PRACTICE #{extra} · {puzzle?.N} NODES · {totalE} EDGES</Text>
        ) : (
          <Text style={styles.sub}>DAILY NO. {day} · {puzzle?.N} NODES · {totalE} EDGES</Text>
        )}

        <View style={styles.stats}>
          <Stat k="Edges" v={`${usedE}/${totalE}`} color={usedE===totalE && totalE>0 ? C.calm : usedE>0 ? C.accent : undefined} />
          <Stat k="Time"   v={fmt(elapsed)} />
          <Stat k="Streak" v={String(streak)} />
        </View>

        {/* hint line */}
        {!started && puzzle && (
          <Text style={styles.hint}>Drag from a marked endpoint to begin</Text>
        )}
        {isStuck && (
          <View style={styles.stuckRow}>
            <Text style={styles.stuckTxt}>No valid moves —</Text>
            <TouchableOpacity onPress={resetTrace}>
              <Text style={styles.stuckBtn}> RESTART TRACE</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* canvas */}
        <View style={[styles.canvas, { width: SIZE, height: SIZE }]}
          {...(locked ? {} : pan.panHandlers)}>

          {puzzle && (
            <Svg width={SIZE} height={SIZE}>
              <Defs>
                <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%"   stopColor={C.accent} stopOpacity="1" />
                  <Stop offset="100%" stopColor={C.accent} stopOpacity="0.3" />
                </RadialGradient>
              </Defs>

              {/* untraced edges */}
              {puzzle.edges.map(([a, b], i) => !usedEdges.has(i) && (
                <Line key={`u${i}`}
                  x1={toPx(puzzle.pos[a].x)} y1={toPx(puzzle.pos[a].y)}
                  x2={toPx(puzzle.pos[b].x)} y2={toPx(puzzle.pos[b].y)}
                  stroke={C.line} strokeWidth={2.5} strokeLinecap="round"
                  opacity={locked ? 0.2 : 0.9}
                />
              ))}

              {/* traced edges */}
              {puzzle.edges.map(([a, b], i) => usedEdges.has(i) && (
                <Line key={`t${i}`}
                  x1={toPx(puzzle.pos[a].x)} y1={toPx(puzzle.pos[a].y)}
                  x2={toPx(puzzle.pos[b].x)} y2={toPx(puzzle.pos[b].y)}
                  stroke={C.accent} strokeWidth={5} strokeLinecap="round"
                  opacity={locked ? 0.3 : 1}
                />
              ))}

              {/* all nodes */}
              {puzzle.pos.map(({ x, y }, i) => {
                const isEndpoint = i === puzzle.startNode || i === puzzle.endNode;
                const isCurrent  = i === cn;
                const inPath     = path.includes(i);

                return (
                  <React.Fragment key={i}>
                    {/* endpoint glow ring */}
                    {isEndpoint && !isCurrent && (
                      <Circle cx={toPx(x)} cy={toPx(y)} r={NODE_R + 6}
                        fill="none" stroke={C.accent} strokeWidth={2}
                        opacity={locked ? 0.15 : 0.55}
                      />
                    )}
                    {/* current node glow */}
                    {isCurrent && (
                      <Animated.View style={{
                        position: 'absolute',
                        left: toPx(x) - 22, top: toPx(y) - 22,
                        width: 44, height: 44, borderRadius: 22,
                        backgroundColor: C.accentLo,
                      }} />
                    )}
                    {/* node fill */}
                    <Circle
                      cx={toPx(x)} cy={toPx(y)}
                      r={isCurrent ? NODE_R + 3 : isEndpoint ? NODE_R + 1 : NODE_R - 2}
                      fill={isCurrent ? C.accent : inPath ? C.accent : isEndpoint ? '#2a1f3d' : C.bg}
                      stroke={isCurrent ? C.accent : isEndpoint ? C.accent : C.dim}
                      strokeWidth={isCurrent ? 0 : isEndpoint ? 2.5 : 1.5}
                      opacity={locked ? 0.25 : 1}
                    />
                  </React.Fragment>
                );
              })}
            </Svg>
          )}

          {locked && (
            <View style={styles.lockedOverlay}>
              <Text style={styles.lockedCheck}>✓</Text>
              <Text style={styles.lockedTitle}>TRACED</Text>
              <Text style={styles.lockedSub}>NEXT PUZZLE IN</Text>
              <Text style={styles.lockedTimer}>{timeToNext}</Text>
            </View>
          )}
        </View>

        {/* buttons */}
        <View style={styles.bar}>
          {isArchive ? (
            <Btn label="← Back to today" onPress={() => { setSolved(false); returnToToday(); }} />
          ) : (
            <Btn label="New puzzle" onPress={() => { resetTrace(); setExtra(e => e+1); }} />
          )}
          {cn !== -1 && !solved && !locked && (
            <Btn label="Restart trace" onPress={resetTrace} />
          )}
          {(cn === -1 || solved || locked) && (
            <Btn label={locked ? 'Done today ✓' : 'How to play'}
              onPress={() => { if (!locked) setShowHelp(true); }} />
          )}
        </View>

        {extra > 0 && !isArchive && (
          <View style={styles.diffBar}>
            {Object.keys(PRACTICE_CFG).map(d => (
              <TouchableOpacity key={d}
                style={[styles.diffBtn, difficulty===d && styles.diffBtnActive]}
                onPress={() => setDifficulty(d)}>
                <Text style={[styles.diffTxt, difficulty===d && styles.diffTxtActive]}>
                  {d.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {!isArchive && (
          <TouchableOpacity style={styles.archiveLinkWrap} onPress={() => setShowArchive(true)}>
            <Text style={styles.archiveLink}>ARCHIVE · 30 DAYS →</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.foot}>
          Trace every edge exactly once without lifting your finger.{'\n'}
          Start from a ringed endpoint. One puzzle a day.
        </Text>
      </View>

      {/* ── win overlay ────────────────────────────────────────────────────── */}
      {solved && (
        <View style={styles.overlay}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>TRACED</Text>
            <Text style={styles.cardMeta}>{isArchive ? `ARCHIVE #${archiveDay}` : `Daily #${day}`}</Text>
            <Text style={styles.cardBig}>{fmt(elapsed)}</Text>
            <Text style={styles.cardSub}>{puzzle?.N} nodes · {puzzle?.edges.length} edges</Text>
            {!isArchive && extra === 0 && (
              <Btn label="Share result" onPress={onShare} wide primary />
            )}
            {isArchive ? (
              <TouchableOpacity onPress={() => { setSolved(false); returnToToday(); }}>
                <Text style={styles.again}>← back to today</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity onPress={() => { setSolved(false); resetTrace(); setExtra(e=>e+1); }}>
                <Text style={styles.again}>play another →</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* ── archive sheet ─────────────────────────────────────────────────── */}
      <Modal visible={showArchive} transparent animationType="slide" onRequestClose={() => setShowArchive(false)}>
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>ARCHIVE</Text>
              <TouchableOpacity onPress={() => setShowArchive(false)}><Text style={styles.sheetClose}>✕</Text></TouchableOpacity>
            </View>
            <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
              {Array.from({length:30},(_,i)=>day-1-i).map(d=>{
                const solve=solves[d], isCurrent=d===archiveDay;
                return (
                  <TouchableOpacity key={d} style={[styles.archiveRow, isCurrent&&styles.archiveRowActive]} onPress={()=>openArchiveDay(d)}>
                    <View>
                      <Text style={[styles.archiveRowDate, isCurrent&&{color:C.accent}]}>{fmtDate(d)}</Text>
                      <Text style={styles.archiveRowNum}>#{d}</Text>
                    </View>
                    <View style={styles.archiveRowRight}>
                      {solve ? (
                        <><Text style={styles.archiveRowTime}>{fmt(solve.time)}</Text><Text style={styles.archiveRowSub}>{solve.label}</Text></>
                      ) : (
                        <Text style={[styles.archiveRowPlay, isCurrent&&{color:C.accent}]}>{isCurrent?'PLAYING':'PLAY →'}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={styles.helpClose} onPress={() => setShowArchive(false)}>
              <Text style={styles.helpCloseTxt}>CLOSE</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── how to play ───────────────────────────────────────────────────── */}
      <Modal visible={showHelp} transparent animationType="fade" onRequestClose={() => setShowHelp(false)}>
        <View style={styles.overlay}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>HOW TO PLAY</Text>
            <ScrollView style={styles.helpScroll} showsVerticalScrollIndicator={false}>
              <HelpRow n="1" text="Trace every line on the graph exactly once without lifting your finger." />
              <HelpRow n="2" text="Start from one of the two ringed nodes — these are your only valid starting points." />
              <HelpRow n="3" text="Drag your finger from node to node. A violet line shows where you've been." />
              <HelpRow n="4" text="You cannot retrace an edge. If you get stuck, tap Restart Trace." />
              <HelpRow n="5" text="Finish at the other ringed node to complete the puzzle." />
              <HelpRow n="6" text="A new puzzle drops every day — same graph for everyone." />
              <HelpRow n="7" text="Replay the last 30 days from the Archive." />
            </ScrollView>
            <TouchableOpacity style={styles.helpClose} onPress={() => setShowHelp(false)}>
              <Text style={styles.helpCloseTxt}>GOT IT</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── small components ──────────────────────────────────────────────────────────

const Stat = ({ k, v, color }) => (
  <View style={styles.stat}>
    <Text style={styles.statK}>{k.toUpperCase()}</Text>
    <Text style={[styles.statV, color && { color }]}>{v}</Text>
  </View>
);

const Btn = ({ label, onPress, wide, primary }) => (
  <TouchableOpacity style={[styles.btn, wide&&styles.btnWide, primary&&styles.btnPrimary]} onPress={onPress}>
    <Text style={[styles.btnTxt, primary&&styles.btnTxtPrimary]}>{label.toUpperCase()}</Text>
  </TouchableOpacity>
);

const HelpRow = ({ n, text }) => (
  <View style={styles.helpRow}>
    <Text style={styles.helpN}>{n}</Text>
    <Text style={styles.helpTxt}>{text}</Text>
  </View>
);

// ── styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex:1, backgroundColor:C.bg, alignItems:'center', justifyContent:'center' },
  app:  { width:'100%', maxWidth:460, paddingHorizontal:14, alignItems:'center' },

  title: { fontSize:46, letterSpacing:10, color:C.accent, paddingLeft:10, fontFamily:'Syne_800ExtraBold' },
  sub:   { fontSize:11, letterSpacing:4, color:C.dim, marginTop:6, fontFamily:'DMMono_400Regular' },

  archiveBanner:     { alignItems:'center', marginTop:6, gap:4 },
  archiveBannerTxt:  { fontSize:10, letterSpacing:3, color:C.accent, fontFamily:'DMMono_400Regular' },
  archiveBannerBack: { fontSize:10, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },

  stats: { flexDirection:'row', gap:10, marginVertical:14, width:SIZE },
  stat:  { flex:1, borderWidth:1, borderColor:C.line, borderRadius:12, paddingVertical:9, alignItems:'center' },
  statK: { fontSize:9, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },
  statV: { fontSize:23, color:C.ink, marginTop:3, fontFamily:'DMMono_500Medium' },

  hint:     { fontSize:10, letterSpacing:2, color:C.dim, marginBottom:8, fontFamily:'DMMono_400Regular' },
  stuckRow: { flexDirection:'row', alignItems:'center', marginBottom:8 },
  stuckTxt: { fontSize:10, letterSpacing:1, color:C.dim, fontFamily:'DMMono_400Regular' },
  stuckBtn: { fontSize:10, letterSpacing:2, color:C.tense, fontFamily:'DMMono_500Medium' },

  canvas: { borderWidth:1, borderColor:C.line, borderRadius:18,
            backgroundColor:'rgba(0,0,0,0.22)', overflow:'hidden' },

  lockedOverlay: { position:'absolute', top:0, left:0, right:0, bottom:0,
                   alignItems:'center', justifyContent:'center', backgroundColor:'rgba(10,14,26,0.80)' },
  lockedCheck:   { fontSize:30, color:C.accent, marginBottom:2 },
  lockedTitle:   { fontSize:18, letterSpacing:5, color:C.accent, fontFamily:'Syne_800ExtraBold' },
  lockedSub:     { fontSize:10, letterSpacing:3, color:C.dim, marginTop:20, fontFamily:'DMMono_400Regular' },
  lockedTimer:   { fontSize:34, color:C.ink, marginTop:6, fontFamily:'DMMono_500Medium' },

  bar:           { flexDirection:'row', gap:10, marginTop:16, width:SIZE },
  btn:           { flex:1, borderWidth:1, borderColor:C.line, borderRadius:10, paddingVertical:12, alignItems:'center' },
  btnWide:       { flex:0, width:'100%', marginTop:8 },
  btnPrimary:    { borderColor:C.accent, backgroundColor:C.accentLo },
  btnTxt:        { fontSize:11, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },
  btnTxtPrimary: { color:C.accent },

  diffBar:       { flexDirection:'row', gap:8, marginTop:10, width:SIZE },
  diffBtn:       { flex:1, borderWidth:1, borderColor:C.line, borderRadius:8, paddingVertical:8, alignItems:'center' },
  diffBtnActive: { borderColor:C.accent, backgroundColor:C.accentLo },
  diffTxt:       { fontSize:10, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },
  diffTxtActive: { color:C.accent },

  archiveLinkWrap: { marginTop:12 },
  archiveLink:     { fontSize:10, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },
  foot:            { marginTop:10, fontSize:10, letterSpacing:1, color:C.dim, textAlign:'center', lineHeight:17, fontFamily:'DMMono_400Regular' },

  overlay: { position:'absolute', top:0, left:0, right:0, bottom:0,
             backgroundColor:'rgba(6,9,18,0.92)', alignItems:'center', justifyContent:'center', padding:24 },
  card:    { width:'100%', maxWidth:350, borderWidth:1, borderColor:C.line,
             borderRadius:20, backgroundColor:'#10182c', padding:30, alignItems:'center' },

  cardTitle: { fontSize:28, letterSpacing:6, color:C.accent, fontFamily:'Syne_800ExtraBold', textAlign:'center' },
  cardMeta:  { fontSize:12, color:C.dim, marginTop:14, letterSpacing:1, fontFamily:'DMMono_400Regular' },
  cardBig:   { fontSize:40, color:C.ink, marginVertical:4, fontFamily:'DMMono_500Medium' },
  cardSub:   { fontSize:12, color:C.dim, letterSpacing:1, marginBottom:16, fontFamily:'DMMono_400Regular' },
  again:     { color:C.dim, fontSize:12, letterSpacing:1, marginTop:18, fontFamily:'DMMono_400Regular' },

  helpScroll:   { width:'100%', marginTop:16, marginBottom:8 },
  helpRow:      { flexDirection:'row', alignItems:'flex-start', marginBottom:14 },
  helpN:        { width:22, fontSize:13, color:C.accent, fontFamily:'DMMono_500Medium' },
  helpTxt:      { flex:1, fontSize:13, color:C.ink, lineHeight:19, fontFamily:'DMMono_400Regular' },
  helpClose:    { marginTop:8, borderWidth:1, borderColor:C.accent, borderRadius:10, paddingVertical:12, paddingHorizontal:32 },
  helpCloseTxt: { fontSize:11, letterSpacing:3, color:C.accent, fontFamily:'DMMono_400Regular' },

  sheetOverlay: { flex:1, justifyContent:'flex-end', backgroundColor:'rgba(6,9,18,0.70)' },
  sheet:        { backgroundColor:'#0d1424', borderTopLeftRadius:24, borderTopRightRadius:24,
                  borderWidth:1, borderColor:C.line, maxHeight:'78%', paddingBottom:8 },
  sheetHeader:  { flexDirection:'row', justifyContent:'space-between', alignItems:'center',
                  paddingHorizontal:24, paddingTop:22, paddingBottom:16,
                  borderBottomWidth:1, borderBottomColor:C.line },
  sheetTitle:   { fontSize:16, letterSpacing:5, color:C.ink, fontFamily:'Syne_800ExtraBold' },
  sheetClose:   { fontSize:18, color:C.dim, paddingHorizontal:4 },
  sheetScroll:  { paddingHorizontal:24 },

  archiveRow:       { flexDirection:'row', justifyContent:'space-between', alignItems:'center',
                      paddingVertical:14, borderBottomWidth:1, borderBottomColor:C.line },
  archiveRowActive: {},
  archiveRowDate:   { fontSize:12, letterSpacing:2, color:C.ink, fontFamily:'DMMono_400Regular' },
  archiveRowNum:    { fontSize:10, letterSpacing:1, color:C.dim, marginTop:2, fontFamily:'DMMono_400Regular' },
  archiveRowRight:  { alignItems:'flex-end', gap:2 },
  archiveRowTime:   { fontSize:13, color:C.accent, fontFamily:'DMMono_500Medium' },
  archiveRowSub:    { fontSize:10, letterSpacing:1, color:C.dim, fontFamily:'DMMono_400Regular' },
  archiveRowPlay:   { fontSize:11, letterSpacing:2, color:C.dim, fontFamily:'DMMono_400Regular' },
});
