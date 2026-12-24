<template>
  <svg v-if="id === 'relay_light'" viewBox="0 0 280 220" aria-hidden="true" :class="{ lit: on }">
    <defs>
      <linearGradient id="shade">
        <stop stop-color="#151517"/><stop offset=".4" stop-color="#414043"/><stop offset="1" stop-color="#181819"/>
      </linearGradient>
      <radialGradient id="lampGlow" cy="0" r="1">
        <stop stop-color="#ffda8f" stop-opacity=".96"/><stop offset=".4" stop-color="#ffad40" stop-opacity=".42"/>
        <stop offset="1" stop-color="#ff9820" stop-opacity="0"/>
      </radialGradient>
      <filter id="diffuse" x="-60%" y="-50%" width="230%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>
    <g stroke-width="1.55">
      <path d="M83 186 48 84l104-46 3 7L57 89l36 98M96 179 68 93l79-38" />
      <path d="m76 111-12 4m18 9-13 5m-7-40 7-4 6 12-8 4Z"/>
      <path v-for="i in 10" :key="i" :d="'M'+(72+i*1.45)+' '+(114+i*4)+'l-9 5'" opacity=".65"/>
      <g fill="url(#shade)">
        <path d="M34 203v-7q5-11 46-11t46 11v7q-3 7-46 7t-46-7Z"/>
        <path d="M34 196q4 6 46 6t46-6M72 186v-14h17v14"/>
        <path d="M77 172v-10h7v10" />
        <g v-for="(pt,i) in ['54 86','80 166','150 44']" :key="i" :transform="'translate('+pt+')'">
          <circle r="9"/><circle r="3.5" fill="#191919"/>
        </g>
      </g>
      <g transform="translate(180 70) rotate(-25)">
        <path class="beam" d="M-41 11 41 11 84 148H-88Z" fill="url(#lampGlow)" stroke="none" filter="url(#diffuse)"/>
        <path fill="url(#shade)" d="M-13-26v-22q0-7 7-7H6q7 0 7 7v22Z"/>
        <path d="M-13-45h26M-13-39h26M-13-33h26" opacity=".55"/>
        <path fill="url(#shade)" d="M-46 12q8-42 46-42t46 42Z"/>
        <path d="M-38 6q6-25 31-32" opacity=".45"/>
        <ellipse cx="0" cy="12" rx="46" ry="12" fill="#272524"/>
        <ellipse class="beam" cx="0" cy="12" rx="44" ry="11" fill="#ffad3c" filter="url(#diffuse)" stroke="none"/>
        <path class="bulb" d="M-16 7Q0 3 16 7a16 14 0 1 1-32 0Z"/>
      </g>
    </g>
  </svg>

  <svg v-else-if="id === 'relay_fan'" viewBox="0 0 280 220" aria-hidden="true" :class="{ lit: on }">
    <defs>
      <linearGradient id="blade" x2="0.75" y2="1">
        <stop stop-color="currentColor" stop-opacity=".38"/><stop offset="1" stop-color="currentColor" stop-opacity=".06"/>
      </linearGradient>
    </defs>
    <g stroke-width="1.4">
      <path d="M131 151v40q9 3 18 0v-40M136 159v34"/>
      <path d="M130 185q-39 1-44 11v7q54 12 108 0v-7q-4-10-44-11M86 196q54 11 108 0"/>
      <circle cx="140" cy="199" r="2" fill="currentColor"/>
      <g transform="translate(140 84)">
        <circle r="76" fill="#18191b"/><circle r="73"/>
        <g :class="{ spinning: on }">
          <path v-for="i in 5" :key="i" :transform="'rotate('+i*72+')'"
            d="M-7-11C-26-49-6-71 17-67Q46-61 46-43C46-24 16-30 9-8Z" fill="url(#blade)"/>
        </g>
        <g opacity=".57" stroke-width=".75">
          <circle v-for="i in 7" :key="i" :r="15+i*7.7"/>
          <path v-for="i in 32" :key="i" :transform="'rotate('+i*11.25+')'" d="M0-15Q3-56 0-73"/>
        </g>
        <circle r="17" fill="#292a2e"/><circle r="14" fill="url(#blade)"/>
        <circle r="3" fill="currentColor" stroke="none"/>
      </g>
    </g>
  </svg>

  <svg v-else viewBox="0 0 300 196" aria-hidden="true">
    <defs>
      <linearGradient id="fold">
        <stop stop-color="#1a1b1e"/><stop offset=".48" stop-color="#47484b"/><stop offset="1" stop-color="#18191b"/>
      </linearGradient>
    </defs>
    <g stroke-width="1.3">
      <path d="M31 27h238v147H31zM36 32h228v137H36zM147 32v137h6V32"/>
      <path d="m95 70 22-22m-18 29 14-14m77 82 17-17m-12 20 8-8" opacity=".5"/>
      <rect x="7" y="9" width="286" height="5" rx="2"/>
      <circle cx="8" cy="11.5" r="4"/><circle cx="292" cy="11.5" r="4"/>
      <g v-for="side in [0,1]" :key="side" :transform="side ? 'translate(300 0) scale(-1 1)' : ''">
        <g class="pleats" :style="{ transform: 'scaleX(' + (1 - percent * 0.008) + ')' }">
          <g v-for="i in 8" :key="i" :transform="'translate('+(19+(i-1)*16.4)+' 0)'">
            <path d="M4 21V9a4 4 0 0 1 8 0v12" fill="#242526"/>
            <path d="M0 20q8-4 16.4 0v165q-8-6-16.4 0Z" fill="url(#fold)"/>
            <path d="M4 24 3 179M13 23l1 154" opacity=".44" stroke-width=".8"/>
          </g>
        </g>
      </g>
    </g>
  </svg>
</template>

<script setup>
/* global defineProps */
defineProps({ id: String, on: Boolean, percent: Number })
</script>

<style scoped>
svg { width: 100%; height: 100%; display: block; color: #d0d0d2; fill: none; stroke: currentColor; stroke-linejoin: round; stroke-linecap: round; }
.lit { color: #ffcb79; }
.beam { opacity: 0; transition: opacity .32s; }
.bulb { fill: #48494a; }
.lit .beam { opacity: 1; }
.lit .bulb { fill: #fffbea; stroke: #fff; }
.pleats { transform-origin: 19px 0; transition: transform .65s ease; }
.spinning { animation: spin 1.7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .spinning { animation: none; }
  .beam, .pleats { transition: none; }
}
</style>
