// The runtime path keeps core's `<Lottie src>` build pass away: this fixture feeds compiled .bin URLs directly.
import { Component, Lottie, mount } from '@geastack/core/runtime'
import loader from './loader.bin?url'
import heart from './heart.bin?url'
import check from './check.bin?url'
import './app.css'

const events: unknown[][] = []
const names = ['ready', 'error', 'complete', 'loopCompleted', 'frame', 'play', 'pause', 'stop', 'marker']
const track = (id: string) => Object.fromEntries(names.map((name) => [name, (payload?: unknown) => events.push([id, name, payload])]))
Object.assign(globalThis, { events })

export class App extends Component {
  loader = null
  heart = null
  check = null
  counted = null
  fast = null
  reverse = null
  pausing = null
  reactive = null
  reactiveSpeed = 1
  status = 'Tap to save'

  created() {
    Object.assign(globalThis, { app: this })
  }

  template() {
    return (
      <div>
        <Lottie class="loader" src={loader} autoplay loop lottieRef={this.loader} subscriptions={track('loader')} />
        <div class="heart-row" onClick={() => this.heart?.playSegments([12, 48])}>
          <Lottie class="heart" src={heart} lottieRef={this.heart} subscriptions={track('heart')} />
        </div>
        <div class="check-row" onClick={() => this.check?.playSegments([0, 45])}>
          <Lottie
            class="check"
            src={check}
            lottieRef={this.check}
            subscriptions={{ ...track('check'), complete: () => (this.status = 'Saved') }}
          />
          <span class="status">{this.status}</span>
        </div>
        <Lottie class="counted" src={loader} loop={2} lottieRef={this.counted} subscriptions={track('counted')} />
        <Lottie class="fast" src={check} speed={2} lottieRef={this.fast} subscriptions={track('fast')} />
        <Lottie class="reverse" src={check} direction="reverse" lottieRef={this.reverse} subscriptions={track('reverse')} />
        <Lottie class="missing" src="/missing.bin" subscriptions={track('missing')} />
        <Lottie class="reactive" src={check} speed={this.reactiveSpeed} lottieRef={this.reactive} subscriptions={track('reactive')} />
        <Lottie
          class="pausing"
          src={check}
          lottieRef={this.pausing}
          subscriptions={{
            ...track('pausing'),
            frame: (event) => {
              events.push(['pausing', 'frame', event])
              if (event.currentFrame >= 5) this.pausing?.pause()
            },
          }}
        />
        <div class="box">
          <Lottie class="unsized" src={heart} subscriptions={track('unsized')} />
        </div>
      </div>
    )
  }
}

mount(App)
