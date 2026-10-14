// stats-client.tsx - the terminal IDENTICAL tab's drawing surface. It draws the lines the
// hooks module computed from activity.json (nothing is computed here) and forwards keys:
// r, tab, up, down and ctrl+s reach it once a click has given it the focus (ClientSurface.onKey).

import type { ClientModule } from 'claude-code'
import type { Line } from '../types'

type Props = { lines: Line[] }

const StatsClient: ClientModule<Props, true> = (props, surface) => {
  if (surface.state === undefined) {
    surface.onKey(k => surface.post({ key: k.key, ctrl: k.ctrl === true, meta: k.meta === true }))
    surface.setState(true)
  }
  const { Box, Text } = surface.elements
  return (
    <Box flexDirection="column">
      {props.lines.map(line =>
        line.length === 0 ? (
          <Text> </Text>
        ) : (
          <Text>
            {line.map(s => {
              const style: { color?: string; bold?: boolean; dimColor?: boolean; backgroundColor?: string } = {}
              if (s.c) style.color = s.c
              if (s.b) style.bold = true
              if (s.d) style.dimColor = true
              if (s.bg) style.backgroundColor = s.bg
              return <Text {...style}>{s.t}</Text>
            })}
          </Text>
        ),
      )}
    </Box>
  )
}

export default StatsClient
