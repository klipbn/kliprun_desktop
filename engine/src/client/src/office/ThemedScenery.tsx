import { useId } from 'react';
import type { Furniture, OfficeWorld } from './layout';
import type { OfficeLayout } from './preferences';

type Theme = Exclude<OfficeLayout, 'loft' | 'pods' | 'studio'>;
const COLORS = {
  orbital: { outside: '#070f23', floor: '#1b2c45', line: '#30455f', work: '#233e56', waiting: '#343455', lounge: '#263e4f', accent: '#7cdbef', metal: '#7c9bb3', dark: '#142536', light: '#d5f3ff', names: ['MISSION DECK', 'MISSION CONTROL', 'CREW LOUNGE'] },
  greenhouse: { outside: '#193b33', floor: '#365849', line: '#446a55', work: '#65764c', waiting: '#536b61', lounge: '#586847', accent: '#e3d397', metal: '#b49469', dark: '#324c3c', light: '#f5ebc5', names: ['GROWTH LAB', 'GARDEN TABLE', 'TEA GARDEN'] },
  arcade: { outside: '#130d26', floor: '#211b38', line: '#3d2d55', work: '#302544', waiting: '#343052', lounge: '#412b48', accent: '#e890d6', metal: '#71528c', dark: '#201a32', light: '#f6dff9', names: ['PLAYER ONE', 'CO-OP LOBBY', 'HIGH SCORE LOUNGE'] },
  factory: { outside: '#262b2c', floor: '#4b5047', line: '#3e433d', work: '#5e6655', waiting: '#5d5950', lounge: '#515c50', accent: '#e5bf6b', metal: '#78917b', dark: '#293b35', light: '#f1dfb7', names: ['MACHINE SHOP · SHIFT A', 'SHIFT BRIEFING', 'WORKERS CANTEEN'] },
  horde: { outside: '#314d42', floor: '#667653', line: '#5c6c49', work: '#775e43', waiting: '#75544b', lounge: '#6d6445', accent: '#e2be7e', metal: '#a87d50', dark: '#453c31', light: '#f6e5bd', names: ['ARTISANS CAMP', 'KHAN COUNCIL', 'CARAVAN REST'] },
} as const;

function Star({ x, y, color = '#e9c985', size = 11 }: { x: number; y: number; color?: string; size?: number }) {
  return <path transform={`translate(${x} ${y}) scale(${size / 10})`} d="M0-10 3-3 10-3 5 2 7 10 0 6-7 10-5 2-10-3-3-3Z" fill={color} />;
}

function Leaf({ x = 0, y = 0, scale = 1 }: { x?: number; y?: number; scale?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <path d="M0 0V-42" stroke="#819c62" strokeWidth="3" />
    <path d="M0-8C-34-12-35-39-9-29L0-18C7-49 33-48 26-25L0-8M0-30C-21-33-24-59-6-50L0-39C8-67 29-59 17-43Z" fill="#8bb578" />
    <path d="M0-6C-21 0-31-16-15-19L0-12C15-29 36-12 17-7Z" fill="#bdcd89" />
  </g>;
}

function Backdrop({ theme, width }: { theme: Theme; width: number }) {
  if (theme === 'orbital') return <g><title>Earth observation window</title>
    <rect x="20" y="14" width={width - 40} height="73" rx="16" fill="#080f24" stroke="#577a96" strokeWidth="4" />
    {Array.from({ length: 36 }, (_, i) => <rect key={i} x={35 + (i * 173 % (width - 75))} y={22 + i * 19 % 53} width={i % 4 ? 2 : 4} height="2" fill={i % 3 ? '#b6ddf5' : '#e6caa6'} className="office-window-lights" />)}
    <svg x={width * .47 - 95} y="16" width="190" height="68" viewBox="0 0 190 68" overflow="hidden">
      <ellipse cx="95" cy="110" rx="125" ry="104" fill="#487ba3" stroke="#9cdfef" strokeWidth="5" />
      <path d="M-10 65 12 39 40 38 57 23 88 30 92 46 122 50 112 70ZM126 25l30 8 13 21 34 10-14 22-30-18-27-6Z" fill="#8eb39b" />
      <path d="M12 55Q65 18 135 45M64 62Q104 29 172 55" fill="none" stroke="#e0eff0" strokeWidth="6" opacity=".55" />
    </svg>
    {[.23, .72].map(x => <path key={x} d={`M${width * x} 15v71`} stroke="#496079" strokeWidth="11" />)}
    <g transform={`translate(${width - 157} 37)`}><rect width="110" height="28" rx="3" fill="#213d53" stroke="#5b8199" /><text x="55" y="18" textAnchor="middle" fill="#9be6ef" fontSize="11" letterSpacing="2">ORBIT 042</text></g>
  </g>;
  if (theme === 'greenhouse') return <g><title>Glass canopy</title>
    <rect x="20" y="14" width={width - 40} height="70" fill="#9eafa0" />
    <path d={`M20 75Q${width * .25} 8 ${width * .5} 66T${width - 20} 52V84H20Z`} fill="#5e826d" />
    {Array.from({ length: Math.ceil(width / 155) }, (_, i) => <g key={i} transform={`translate(${i * 155 + 45} 0)`}>
      <path d="M0 15v68M0 20 65 81M-65 81 0 20" fill="none" stroke="#37584c" strokeWidth="5" />
      <path d="M25 18v20" stroke="#afbc91" strokeWidth="2" /><path d="M14 38h22l-3 13H17Z" fill="#ac8261" /><Leaf x={25} y={40} scale={.55} />
    </g>)}
    <path d={`M20 83H${width - 20}M20 17H${width - 20}`} stroke="#b0bea1" strokeWidth="6" />
    <g transform={`translate(${width * .5 - 85} 29)`}><rect width="170" height="31" rx="3" fill="#304d3f" stroke="#d0c795" /><text x="85" y="21" textAnchor="middle" fill="#f1dfac" fontSize="13" letterSpacing="3">THE GREENHOUSE</text></g>
  </g>;
  if (theme === 'arcade') return <g><title>Neon skyline</title>
    <rect x="20" y="14" width={width - 40} height="71" fill="#19132f" />
    {Array.from({ length: Math.ceil(width / 63) }, (_, i) => <g key={i} transform={`translate(${i * 63 + 25} 0)`}>
      <path d={`M0 82V${38 + i * 17 % 30}h39v${44 - i * 17 % 30}Z`} fill={i % 2 ? '#35234a' : '#262b4c'} stroke="#69457a" />
      {[0, 1, 2].map(row => <path key={row} d={`M7 ${57 + row * 8}h5m8 0h5`} stroke={i % 2 ? '#bd72ab' : '#69a2bf'} strokeWidth="2" />)}
    </g>)}
    <g transform={`translate(${width * .47 - 122} 23)`} className="office-neon-sign">
      <rect width="244" height="46" rx="7" fill="#241a38" stroke="#e78fc9" strokeWidth="2" />
      <text x="122" y="31" textAnchor="middle" fill="#f8b8e7" fontSize="23" fontWeight="bold" letterSpacing="5">INSERT COIN</text>
    </g>
    <path d={`M20 85H${width - 20}`} stroke="#7ad8e6" strokeWidth="3" />
    <g transform={`translate(${width - 116} 42)`}><Star x={0} y={0} color="#d5acfa" /><text x="19" y="5" fill="#b5e4ec" fontSize="12">1UP</text></g>
  </g>;
  if (theme === 'factory') return <g><title>Overhead crane</title>
    <rect x="20" y="14" width={width - 40} height="70" fill="#656b61" />
    {Array.from({ length: Math.ceil(width / 180) }, (_, i) => <g key={i} transform={`translate(${i * 180 + 30} 18)`}>
      <rect width="120" height="48" fill="#303f40" stroke="#929b8d" strokeWidth="4" />
      <path d="M40 0v48M80 0v48M0 24h120" stroke="#7c887c" strokeWidth="3" /><path d="M6 6h29v13H6Z" fill="#a7b2a1" opacity=".5" />
    </g>)}
    <path d={`M20 77H${width - 20}`} stroke="#2c3734" strokeWidth="13" />
    <path d={`M20 74H${width - 20}`} stroke="#ccac64" strokeWidth="6" />
    <g transform={`translate(${width * .7} 25)`}><rect x="-33" width="66" height="15" fill="#d2af60" stroke="#3e4238" strokeWidth="3" /><path d="M-18 3 0 13M2 3l18 10" stroke="#4d4e3d" strokeWidth="4" />
      <path d="M0 15v24q14 9 0 18q-10 0-8-8" fill="none" stroke="#b8b8a1" strokeWidth="5" />
    </g>
    <g transform={`translate(${width * .39 - 100} 20)`}><rect width="200" height="41" fill="#913e35" stroke="#cfaa76" strokeWidth="2" /><Star x={23} y={20} size={10} /><text x="118" y="17" textAnchor="middle" fill="#f5dfac" fontSize="10" letterSpacing="2">PRODUCTION PLAN</text><text x="118" y="32" textAnchor="middle" fill="#f5dfac" fontSize="12" fontWeight="bold">QUALITY · 1984</text></g>
  </g>;
  return <g><title>Steppe horizon</title>
    <rect x="20" y="14" width={width - 40} height="71" fill="#a3b2a1" />
    <circle cx={width - 120} cy="39" r="19" fill="#efcf8c" />
    <path d={`M20 70Q${width * .17} 30 ${width * .4} 63T${width - 20} 54V86H20Z`} fill="#7b9273" />
    <path d={`M20 79Q${width * .4} 40 ${width * .7} 73T${width - 20} 68V86H20Z`} fill="#586e50" />
    {[.23, .72].map(x => <g key={x} transform={`translate(${width * x} 65)`}>
      <title>Felt yurt</title><path d="M-41-4Q0-54 41-4V15Q0 23-41 15Z" fill="#dbca9f" stroke="#796348" strokeWidth="2" />
      <path d="M-41-4H41M-40 9H40" stroke="#a5694c" strokeWidth="3" /><path d="M-8 17V-1H8v18" fill="#63513b" />
      <path d="M0-25-24-4M0-25 24-4" fill="none" stroke="#b4a17c" strokeWidth="2" /><ellipse cy="-25" rx="10" ry="3" fill="#8b7150" />
    </g>)}
    {[.09, .85].map((x, i) => <g key={x} transform={`translate(${width * x} 29)`}>
      <path d="M0-9v57" stroke="#c6ae7f" strokeWidth="3" /><path d="M2-8h36l-7 14 7 15H2Z" fill={i ? '#3f5d65' : '#874b40'} stroke="#c7a774" />
      <circle cx="16" cy="5" r="6" fill="none" stroke="#dec58f" strokeWidth="2" />
      <path d="M0 48-5 57M0 48l5 9" stroke="#6b6043" strokeWidth="2" />
    </g>)}
    <g transform={`translate(${width * .47 - 93} 24)`}><path d="M-7 0H193L181 45H5Z" fill="#734638" stroke="#cba975" strokeWidth="2" /><text x="93" y="20" textAnchor="middle" fill="#f1d5a0" fontSize="12" letterSpacing="3">GOLDEN HORDE</text><text x="93" y="35" textAnchor="middle" fill="#d4bd94" fontSize="9" letterSpacing="2">THE GREAT STEPPE</text></g>
  </g>;
}

function Workstation({ theme }: { theme: Theme }) {
  const p = COLORS[theme];
  if (theme === 'factory') return <g><title>Metal lathe</title>
    <path d="M-48-28h96v15h-96Z" fill="#b3b49b" /><path d="M-43-18h17v25h-17M28-18h15v25H28" fill="#547765" stroke="#324b40" strokeWidth="3" />
    <path d="M-51-61h32v36h-32Z" fill="#7c9a7e" stroke="#304b40" strokeWidth="3" /><path d="M-47-57h24v8h-24Z" fill="#aeb996" />
    <circle cx="-35" cy="-39" r="11" fill="#394f46" stroke="#bec6ab" strokeWidth="3" /><g className="office-machine-wheel"><path d="M-35-48v18M-44-39h18" stroke="#9cae96" strokeWidth="3" /></g>
    <path d="M-20-42h48v10h-48Z" fill="#b9b6a0" /><path d="M27-56h18v30H27Z" fill="#789679" stroke="#354e41" strokeWidth="2" />
    <path d="M-12-32h30v8h-30Z" fill="#52594c" /><circle cx="6" cy="-25" r="7" fill="#3f5549" stroke="#c5c3a4" strokeWidth="2" />
    <path d="M-45-68v-18h18" fill="none" stroke="#b6b69c" strokeWidth="3" /><path d="M-29-89h14l-4 9h-10Z" fill="#d7c780" />
    <circle cx="-44" cy="-46" r="2" fill="#d1a358" /><path d="M34-52h5v4h-5Z" fill="#9e493e" />
  </g>;
  if (theme === 'horde') return <g><title>Low writing table</title>
    <path d="M-50-27h100v10h-100Z" fill="#ba9361" stroke="#604832" strokeWidth="2" /><path d="M-44-17h8v17h-8M36-17h8v17h-8" fill="#7c5738" />
    <path d="M-31-43 8-47 24-27-19-24Z" fill="#e2d0a3" stroke="#a58c61" /><path d="M-21-37l17-3 9 5-11 5" fill="none" stroke="#6b8a81" strokeWidth="2" />
    <path d="m21-29 13-32" stroke="#c2b498" strokeWidth="2" /><path d="m29-49-2-13 12-8-5 16Z" fill="#d5c9ab" /><path d="M24-34h10v9H24Z" fill="#4c5145" />
    <rect x="-48" y="-40" width="13" height="11" rx="2" fill="#9a673d" /><path d="M-47-39h11" stroke="#d7b66c" strokeWidth="3" />
  </g>;
  if (theme === 'arcade') return <g><title>Arcade cabinet</title>
    <path d="M-42-79h72l13 19-6 65h-77l-5-45Z" fill="#4a3465" stroke="#b285c1" strokeWidth="2" />
    <path d="M-36-73h60v12h-60Z" fill="#e2a1d6" /><text x="-6" y="-64" textAnchor="middle" fontSize="7" fill="#442b5c" letterSpacing="1">KLOP RUN</text>
    <path d="M-32-55h54l7 28h-62Z" fill="#151f35" stroke="#79c9d2" strokeWidth="2" />
    <path d="M-22-43h9v8h-9m18-13h8v8h-8m15 3h8v8h-8" fill="#db9bcc" className="office-screen-lines" />
    <path d="M-39-24h74l5 14h-84Z" fill="#665186" /><path d="M-20-22v-9" stroke="#bec7d2" strokeWidth="3" /><circle cx="-20" cy="-32" r="4" fill="#eea4a8" />
    <circle cx="6" cy="-20" r="3" fill="#77d8dd" /><circle cx="18" cy="-19" r="3" fill="#e5bd77" /><path d="M-10-3h14v5h-14Z" fill="#171c2b" />
  </g>;
  if (theme === 'greenhouse') return <g><title>Potting bench</title>
    <path d="M-51-26h102v11H-51Z" fill="#c4a378" stroke="#795b3f" strokeWidth="2" /><path d="M-43-15V3M43-15V3M-43-3h86" stroke="#8d6d47" strokeWidth="6" />
    <path d="M-38-43h23l-4 18h-15Z" fill="#b47f5d" /><g className="office-leaves"><Leaf x={-27} y={-41} scale={.65} /></g>
    <path d="M-6-54h43v27H-6Z" fill="#41574a" stroke="#baa279" strokeWidth="3" /><path d="M-1-49h33v17H-1Z" fill="#8fac94" /><path d="M5-43h20M5-37h12" stroke="#dce5b8" strokeWidth="2" />
    <path d="M7-25h18v6H7Z" fill="#58705a" /><path d="M-9-21H4" stroke="#e2d1a1" strokeWidth="3" />
    <path d="M-48-24h8v-13h8v13" fill="none" stroke="#d4c69b" strokeWidth="2" />
  </g>;
  return <g><title>Flight console</title>
    <path d="M-49-53h98l9 32H-58Z" fill="#4c6c85" stroke="#88adbf" strokeWidth="2" /><path d="M-56-20H56v12H-56Z" fill="#7594a8" /><path d="M-45-8v14M45-8v14" stroke="#2a445a" strokeWidth="8" />
    <path d="M-40-48h36v20h-36Z" fill="#0d2b40" stroke="#85bac4" /><path d="M5-48h35v20H5Z" fill="#152e49" stroke="#86a3c0" />
    <path d="M-34-34l8-7 6 4 9-7M10-35h25" fill="none" stroke="#80e3d5" strokeWidth="2" className="office-screen-lines" />
    <circle cx="22" cy="-39" r="6" fill="none" stroke="#cab4eb" /><path d="M-30-17h24M7-17h18" stroke="#accbd3" strokeWidth="3" /><circle cx="40" cy="-17" r="3" fill="#e9c881" />
    <path d="M-44-65h9v9h-9Z" fill={p.light} />
  </g>;
}

function ThemeFurniture({ item, theme }: { item: Furniture; theme: Theme }) {
  const p = COLORS[theme], w = item.width;
  if (item.kind === 'desk') return <Workstation theme={theme} />;
  if (item.kind === 'bench') return <g transform={`translate(${w / 2} 0)`}>
    <rect x={-w / 2} y="-27" width={w} height="23" rx="3" fill={p.dark} stroke={p.metal} strokeWidth="2" />
    <path d={`M${-w / 2 + 8}-3v13M${w / 2 - 8}-3v13`} stroke={p.metal} strokeWidth="6" />
    <path d={`M${-w / 2 + 6}-15h${w - 12}`} stroke={p.accent} strokeWidth="2" opacity=".5" />
  </g>;
  if (item.kind === 'plant') {
    if (theme === 'greenhouse') return <><path d="M-17-8h34L12 9h-24Z" fill="#ad7f5c" /><Leaf scale={1.1} /></>;
    if (theme === 'factory') return <g><title>Pressure tank</title><rect x="-14" y="-62" width="28" height="66" rx="8" fill="#7d8d79" stroke="#38483f" strokeWidth="3" /><path d="M-15-48h30M-15-12h30" stroke="#b1ac8d" strokeWidth="4" /><circle cy="-49" r="7" fill="#e0d4af" /><path d="M0-49l3-4" stroke="#6b4c3b" strokeWidth="2" /><path d="M-6-63v-9H8" stroke="#b1ac8d" strokeWidth="4" fill="none" /></g>;
    if (theme === 'horde') return <g><title>Camp standard</title><path d="M0 7v-79" stroke="#c3a473" strokeWidth="4" /><path d="M4-64h28l-5 16 5 16H4Z" fill="#9c5442" stroke="#e4bd75" /><circle cx="16" cy="-49" r="5" stroke="#dec38e" fill="none" /><path d="m-11 9 11-9 11 9" stroke="#6a5238" strokeWidth="4" fill="none" /></g>;
    return <g><title>{theme === 'arcade' ? 'Speaker tower' : 'Oxygen garden'}</title><rect x="-17" y="-60" width="34" height="66" rx="5" fill={p.dark} stroke={p.metal} strokeWidth="2" />
      {theme === 'arcade' ? <><circle cy="-42" r="10" fill="#34243e" stroke={p.accent} strokeWidth="2" /><circle cy="-16" r="12" fill="#34243e" stroke="#7ac9d8" strokeWidth="2" /></> : <><rect x="-12" y="-54" width="24" height="43" rx="8" fill="#3f6c68" /><Leaf x={0} y={-11} scale={.55} /><path d="M-11 0h22" stroke={p.accent} strokeWidth="2" /></>}
    </g>;
  }
  if (item.kind === 'board') return <g><title>{theme === 'horde' ? 'Council map' : theme === 'factory' ? 'Shift production board' : theme === 'arcade' ? 'High score board' : 'Planning board'}</title>
    <path d={`M${-w / 2 + 10}-6v22M${w / 2 - 10}-6v22`} stroke={p.metal} strokeWidth="5" />
    <rect x={-w / 2} y="-56" width={w} height="49" rx="3" fill={theme === 'factory' ? '#933f35' : p.dark} stroke={p.metal} strokeWidth="3" />
    {theme === 'factory' && <Star x={-w / 2 + 17} y={-40} size={7} />}
    <path d={`M${-w / 2 + 30}-41h${w - 45}M${-w / 2 + 15}-30h${w - 30}M${-w / 2 + 15}-19h${w * .45}`} stroke={p.accent} strokeWidth="2" />
  </g>;
  if (item.kind === 'coffee') return <g><title>{theme === 'horde' ? 'Camp cauldron' : theme === 'factory' ? 'Canteen samovar' : theme === 'arcade' ? 'Soda machine' : 'Tea station'}</title>
    {theme === 'horde' ? <><path d="m-24 4 48-8m-45-1 42 10" stroke="#9c7048" strokeWidth="7" /><path className="office-flame" d="M-12-4Q-23-19-7-27Q-8-42 3-48Q20-31 8-24Q26-16 14-4Z" fill="#e7a44f" /><path d="M-21-51h42Q25-25 0-24Q-25-25-21-51Z" fill="#3b4540" stroke="#b5a783" strokeWidth="2" /><path d="M-25-51q25-27 50 0" fill="none" stroke="#c4ad7e" strokeWidth="2" /></> : <><rect x="-23" y="-64" width="46" height="69" rx="5" fill={p.metal} stroke={p.dark} strokeWidth="2" /><rect x="-16" y="-55" width="32" height="28" rx="2" fill={p.dark} /><path d="M-10-44h15M-10-36h22" stroke={p.accent} strokeWidth="3" /><rect x="-7" y="-22" width="14" height="13" fill={p.light} /><circle cx="13" cy="-17" r="3" fill={p.accent} /></>}
    <path className="office-steam" d="M-4-78v10M4-85v15" stroke={p.light} strokeWidth="2" opacity=".6" />
  </g>;
  if (item.kind === 'sofa') return <g><title>{theme === 'horde' ? 'Carpet and cushions' : theme === 'factory' ? 'Canteen bench' : 'Lounge seating'}</title>
    <ellipse cy="9" rx={w / 2} ry="12" fill="#101c24" opacity=".25" />
    <rect x={-w / 2} y={theme === 'horde' ? -17 : -43} width={w} height={theme === 'horde' ? 26 : 47} rx="5" fill={p.dark} stroke={p.metal} strokeWidth="3" />
    <path d={`M${-w / 2 + 7}-8h${w - 14}`} stroke={p.accent} strokeWidth={theme === 'horde' ? 3 : 10} opacity=".55" />
    {Array.from({ length: Math.max(1, Math.floor(w / 90)) }, (_, i) => <rect key={i} x={-w / 2 + 16 + i * 86} y={theme === 'horde' ? -24 : -35} width="40" height="23" rx="4" fill={p.metal} stroke={p.accent} />)}
  </g>;
  return null;
}

export function ThemedScenery({ world, waiting, theme }: { world: OfficeWorld; waiting: number; theme: Theme }) {
  const id = useId().replace(/:/g, ''), p = COLORS[theme];
  return <g aria-hidden="true" data-office-environment={theme}>
    <defs>
      <pattern id={`${id}floor`} width="80" height="60" patternUnits="userSpaceOnUse"><rect width="80" height="60" fill={p.floor} />
        <path d="M0 0H80V60H0Z" stroke={p.line} fill="none" />
        {theme === 'arcade' ? <path d="M0 0 80 60M80 0 0 60" stroke="#72568b" opacity=".2" /> : theme === 'horde' ? <path d="m9 18 3-5 3 5m38 29 3-5 3 5" stroke="#9b9c6b" fill="none" /> : <path d="M5 5h4M71 55h4" stroke={p.accent} opacity=".25" />}
      </pattern>
      <pattern id={`${id}stripe`} width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><rect width="20" height="20" fill="#c9ac65" /><rect width="10" height="20" fill="#41483c" /></pattern>
      <pattern id={`${id}weave`} width="32" height="24" patternUnits="userSpaceOnUse"><path d="M0 12 16 0 32 12 16 24Z" stroke={p.accent} strokeWidth="1.5" opacity=".14" fill="none" /></pattern>
    </defs>
    <rect width={world.width} height={world.height} fill={p.outside} />
    <rect x="18" y="18" width={world.width - 36} height={world.height - 36} rx="8" fill={`url(#${id}floor)`} stroke={p.metal} strokeWidth="2" />
    <Backdrop theme={theme} width={world.width} />
    {world.rooms.map(room => {
      const title = p.names[room.kind === 'work' ? 0 : room.kind === 'waiting' ? 1 : 2];
      return <g key={room.id} data-zone={room.kind === 'waiting' ? 'meeting' : room.kind}>
        <rect x={room.x + 4} y={room.y + 5} width={room.width} height={room.height} rx="7" fill="#101a20" opacity=".28" />
        <rect x={room.x} y={room.y} width={room.width} height={room.height} rx={theme === 'horde' ? 24 : 6} fill={theme === 'horde' ? '#c4b18a' : p[room.kind]} stroke={p.metal} strokeWidth="2" />
        {theme === 'horde' && <rect x={room.x + 12} y={room.y + 60} width={room.width - 24} height={room.height - 72} rx="13" fill={p[room.kind]} />}
        {(theme === 'horde' || theme === 'arcade') && <rect x={room.x + 9} y={room.y + 9} width={room.width - 18} height={room.height - 18} rx="5" fill={`url(#${id}weave)`} />}
        {theme === 'horde' && <g><title>Felt yurt</title>
          <path d={`M${room.x + 8} ${room.y + 65}Q${room.x + room.width / 2} ${room.y - 38} ${room.x + room.width - 8} ${room.y + 65}Z`} fill="#d4c39b" stroke="#69523c" strokeWidth="3" />
          <path d={`M${room.x + room.width / 2} ${room.y + 13} ${room.x + room.width * .2} ${room.y + 65}M${room.x + room.width / 2} ${room.y + 13} ${room.x + room.width * .8} ${room.y + 65}`} stroke="#ad9873" strokeWidth="2" fill="none" />
          <path d={`M${room.x + 12} ${room.y + 64}H${room.x + room.width - 12}`} stroke="#a05c45" strokeWidth="9" />
          <ellipse cx={room.x + room.width / 2} cy={room.y + 14} rx="24" ry="5" fill="#786044" stroke="#e1cda1" strokeWidth="2" />
        </g>}
        {theme === 'factory' && room.kind === 'work' && <g>
          <path d={`M${room.x + 16} ${room.y + 58}H${room.x + room.width - 16}v20`} stroke="#343f38" strokeWidth="9" fill="none" />
          <path d={`M${room.x + 16} ${room.y + 56}H${room.x + room.width - 16}`} stroke="#8d9a84" strokeWidth="3" />
          {[.22, .5, .78].map(x => <g key={x} transform={`translate(${room.x + room.width * x} ${room.y + 57})`}>
            <path d="M0 0v15M-20 27l10-12h20l10 12Z" stroke="#bcc09b" fill="#71816a" strokeWidth="2" /><path d="M-14 28h28" stroke="#e4cb88" strokeWidth="3" />
          </g>)}
        </g>}
        {theme === 'greenhouse' && room.kind === 'work' && <g>
          {[.2, .5, .8].map(x => <g key={x} transform={`translate(${room.x + room.width * x} ${room.y + 79})`}>
            <path d="M-23-10h46l-5 16h-36Z" fill="#98754f" stroke="#c3a477" /><path d="m-23-10 9-29m37 29-9-29" stroke="#bfbc8a" fill="none" /><Leaf x={-8} y={-9} scale={.55} /><Leaf x={12} y={-9} scale={.45} />
          </g>)}
        </g>}
        <path d={`M${room.x + 12} ${room.y + room.height - 10}H${room.x + room.width - 12}`} stroke={theme === 'factory' ? `url(#${id}stripe)` : p.accent} strokeWidth={theme === 'factory' ? 8 : 2} opacity=".6" />
        <rect x={room.x + 12} y={room.y + 10} width={Math.min(room.width - 24, title.length * 7.5 + 20)} height="23" rx="3" fill={p.dark} opacity=".94" />
        <text x={room.x + 21} y={room.y + 26} fill={p.light} fontSize="11" letterSpacing="1.2">{title}<title>{room.label}</title></text>
        {(theme === 'greenhouse' || theme === 'horde') && room.kind === 'work' && <text x={room.x + 21} y={room.y + 43} fill={theme === 'horde' ? '#463b2e' : p.light} fontSize="10">{room.label.length > 26 ? `${room.label.slice(0, 25)}…` : room.label}</text>}
        {room.kind === 'waiting' && <circle cx={room.x + room.width - 13} cy={room.y + 20} r="4" fill={waiting ? '#f1d28b' : p.metal} />}
      </g>;
    })}
    <g data-zone="superwork"><title>Superwork — continuous work over one hour</title></g>
    {[...world.furniture].sort((a, b) => a.y - b.y).map(item => <g key={item.id} transform={`translate(${item.x} ${item.y})`}><ThemeFurniture item={item} theme={theme} /></g>)}
    <g transform={`translate(${world.entry.x} ${world.entry.y})`}><path d="M-28-15h57v31h-57Z" fill={p.dark} stroke={p.accent} strokeWidth="2" /><path d="M-15 0h27m-7-7 7 7-7 7" stroke={p.accent} strokeWidth="3" fill="none" /></g>
    <text x={world.entry.x + 43} y={world.entry.y + 5} fill={p.light} fontSize="10" letterSpacing="1">{theme === 'orbital' ? 'AIRLOCK' : theme === 'horde' ? 'CARAVAN ROAD' : 'ENTRANCE'}</text>
    <g className="office-exit" data-exit-x={world.exit.x} data-exit-y={world.exit.y} transform={`translate(${world.exit.x} ${world.exit.y})`}>
      <title>Exit</title><rect x="-30" y="-18" width="60" height="36" rx="3" fill={p.dark} stroke={p.metal} strokeWidth="2" />
      <path d="M-20 1h38m-7-7 7 7-7 7" stroke={p.accent} strokeWidth="3" fill="none" /><text x="43" y="5" fill={p.light} fontSize="10" letterSpacing="1">EXIT</text>
    </g>
  </g>;
}
