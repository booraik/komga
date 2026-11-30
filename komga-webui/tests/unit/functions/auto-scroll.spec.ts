import {AUTO_SCROLL_RESUME_DELAY, startAutoScroll} from '@/functions/auto-scroll'

const SPEED = 100

// stands in for the scrolling element of the document, as jsdom does not do any layout
function scroller(scrollHeight = 100000, clientHeight = 1000, snap: (top: number) => number = x => x) {
  let top = 0
  return {
    scrollHeight,
    clientHeight,
    get scrollTop() {
      return top
    },
    // like a browser, keeps the position within the scrollable range, and may snap it to the pixel grid
    set scrollTop(value: number) {
      top = snap(Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)))
    },
  }
}

let el: ReturnType<typeof scroller>
let now: number
let frames: Map<number, FrameRequestCallback>
let stop: () => void
let paused: boolean

function use(element: ReturnType<typeof scroller>) {
  el = element
  Object.defineProperty(document, 'scrollingElement', {configurable: true, value: el})
  return el
}

// renders the frames of the given duration, the last one being shortened to end on time
function run(ms: number, frameDuration = 16) {
  const end = now + ms
  while (now < end) {
    now = Math.min(now + frameDuration, end)
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach(callback => callback(now))
  }
}

function start(speed = SPEED) {
  stop = startAutoScroll(speed, () => paused)
}

// auto scroll moves again once the delay has elapsed, and a first frame has been rendered
function resume() {
  run(AUTO_SCROLL_RESUME_DELAY + 16)
}

function moved(ms: number, frameDuration = 16): number {
  const from = el.scrollTop
  run(ms, frameDuration)
  return el.scrollTop - from
}

function interact(type: string, touches?: number) {
  const event = new Event(type, {bubbles: true})
  if (touches !== undefined) Object.assign(event, {touches: new Array(touches).fill({})})
  document.body.dispatchEvent(event)
}

describe('auto scroll', () => {
  beforeEach(() => {
    now = 0
    paused = false
    frames = new Map()
    let id = 0
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.set(++id, callback)
      return id
    })
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(handle => {
      frames.delete(handle)
    })
    use(scroller())
  })

  afterEach(() => {
    stop?.()
    jest.restoreAllMocks()
    delete (document as any).scrollingElement
  })

  describe('movement', () => {
    test('given auto scroll starts then it should wait for the resume delay before moving', () => {
      start()

      run(AUTO_SCROLL_RESUME_DELAY - 16)
      expect(el.scrollTop).toBe(0)

      run(200)
      expect(el.scrollTop).toBeGreaterThan(0)
    })

    test.each([4, 8, 16, 33, 100])('given frames of %sms then the viewport should move down at the given speed', (frameDuration) => {
      start()
      resume()

      expect(moved(3000, frameDuration)).toBeCloseTo(3 * SPEED, 5)
    })

    test('given frames of irregular duration then the distance should only depend on the elapsed time', () => {
      start()
      resume()
      const from = el.scrollTop

      ;[16, 17, 16, 33, 50, 8, 16, 90, 4, 16].forEach(x => run(x, x))

      expect(el.scrollTop - from).toBeCloseTo(SPEED * 266 / 1000, 5)
    })

    test.each([25, 50, 200, 600])('given a speed of %s then the viewport should move that many pixels per second', (speed) => {
      start(speed)
      resume()

      expect(moved(2000)).toBeCloseTo(2 * speed, 5)
    })

    test('given each frame moves by a few pixels at most then the movement should be smooth', () => {
      start(600)
      resume()

      for (let i = 0; i < 100; i++) {
        const step = moved(16)
        expect(step).toBeGreaterThan(0)
        expect(step).toBeLessThanOrEqual(600 * 0.016 + 0.001)
      }
    })

    test.each([
      ['rounds', Math.round],
      ['floors', Math.floor],
      ['snaps to physical pixels', (x: number) => Math.floor(x / 1.5) * 1.5],
    ])('given the browser %s the position then the fraction of pixel should not be lost', (name, snap) => {
      use(scroller(100000, 1000, snap))
      // less than half a pixel per frame
      start(25)
      resume()

      const distance = moved(8000)

      expect(distance).toBeGreaterThanOrEqual(198)
      expect(distance).toBeLessThanOrEqual(200)
    })

    test('given a frame is late then the lost time should not be caught up with a jump', () => {
      start()
      resume()

      expect(moved(5000, 5000)).toBeLessThanOrEqual(SPEED * 0.1)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })
  })

  describe('pause', () => {
    test('given auto scroll is paused then it should not move, and should resume after the delay', () => {
      start()
      resume()
      run(1000)

      paused = true
      expect(moved(60000)).toBe(0)

      paused = false
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given the tab is hidden then it should not move', () => {
      start()
      resume()
      const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)

      expect(moved(60000)).toBe(0)

      hidden.mockReturnValue(false)
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given the tab was not rendered while hidden then it should resume after the delay, without a jump', () => {
      start()
      resume()

      // no frame is rendered for a hidden tab
      now += 600000
      document.dispatchEvent(new Event('visibilitychange', {bubbles: true}))
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })
  })

  describe('user interaction', () => {
    test.each(['wheel', 'mousedown', 'keydown', 'touchmove'])('given a %s event then it should stop at once, and resume after the delay', (type) => {
      start()
      resume()
      run(1000)

      interact(type)
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given the user keeps interacting then the delay should start from the last interaction', () => {
      start()
      resume()

      for (let i = 0; i < 20; i++) {
        interact('wheel')
        expect(moved(1000)).toBe(0)
      }
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 1000 - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given a finger is on the screen then it should not move until the delay after it is lifted', () => {
      start()
      resume()

      interact('touchstart', 1)
      expect(moved(60000)).toBe(0)

      interact('touchend', 0)
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given a touch is cancelled then it should resume after the delay', () => {
      start()
      resume()

      interact('touchstart', 1)
      interact('touchcancel', 0)
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given several fingers then it should not move until the last one is lifted', () => {
      start()
      resume()

      interact('touchstart', 1)
      interact('touchstart', 2)
      interact('touchend', 1)
      expect(moved(60000)).toBe(0)

      interact('touchend', 0)
      run(AUTO_SCROLL_RESUME_DELAY + 16)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given the viewport is scrolled by something else then it should resume from there after the delay', () => {
      start()
      resume()
      run(1000)

      // no event tells about the page slider, the click zones, or the momentum of a touch scroll
      el.scrollTop = 30000
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)
      expect(el.scrollTop).toBe(30000)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
      expect(el.scrollTop).toBeGreaterThan(30000)
      expect(el.scrollTop).toBeLessThan(30000 + 2 * SPEED)
    })

    test('given the viewport keeps being scrolled by something else then it should not fight against it', () => {
      start()
      resume()

      // each frame the viewport is moved up by the momentum of a touch scroll
      let expected = 30000
      el.scrollTop = expected
      for (let i = 0; i < 300; i++) {
        run(16)
        expect(el.scrollTop).toBe(expected)
        expected -= 10
        el.scrollTop = expected
      }

      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)
      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })
  })

  describe('end of scroll', () => {
    test('given the end is reached then it should stop exactly there', () => {
      use(scroller(1250, 1000))
      start()

      run(60000)

      expect(el.scrollTop).toBe(250)
    })

    test('given the end is not a whole number of frames away then it should not go beyond', () => {
      use(scroller(1000 + 100.3, 1000))
      start(600)
      resume()

      const positions = []
      for (let i = 0; i < 30; i++) {
        run(16)
        positions.push(el.scrollTop)
      }

      expect(Math.max(...positions)).toBeCloseTo(100.3, 5)
      expect(positions[positions.length - 1]).toBeCloseTo(100.3, 5)
    })

    test('given there is nothing to scroll then it should not move', () => {
      use(scroller(800, 1000))
      start()

      run(60000)

      expect(el.scrollTop).toBe(0)
    })

    test('given more content is loaded at the end then it should resume after the delay', () => {
      use(scroller(1250, 1000))
      start()
      run(60000)

      el.scrollHeight = 5000
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })

    test('given the content appears after auto scroll has started then it should wait for the delay', () => {
      use(scroller(0, 1000))
      start()
      run(60000)

      el.scrollHeight = 5000
      expect(moved(AUTO_SCROLL_RESUME_DELAY - 16)).toBe(0)

      run(32)
      expect(moved(1000)).toBeCloseTo(SPEED, 5)
    })
  })

  describe('stop', () => {
    test('given auto scroll is stopped then it should not move anymore', () => {
      start()
      resume()
      run(1000)

      stop()

      expect(frames.size).toBe(0)
      expect(moved(60000)).toBe(0)
    })

    test('given auto scroll is stopped then every listener should be removed', () => {
      const added: any[][] = []
      const removed: any[][] = []
      const capture = (options: any) => typeof options === 'boolean' ? options : !!options?.capture
      for (const target of [window, document] as any[]) {
        jest.spyOn(target, 'addEventListener').mockImplementation((type: any, listener: any, options: any) => {
          added.push([target, type, listener, capture(options)])
        })
        jest.spyOn(target, 'removeEventListener').mockImplementation((type: any, listener: any, options: any) => {
          removed.push([target, type, listener, capture(options)])
        })
      }

      start()
      expect(added.map(x => x[1]).sort()).toEqual(['keydown', 'mousedown', 'touchcancel', 'touchend', 'touchmove', 'touchstart', 'visibilitychange', 'wheel'])
      expect(removed).toEqual([])

      stop()
      expect(removed).toHaveLength(added.length)
      added.forEach(listener => expect(removed).toContainEqual(listener))
    })

    test('given the listeners then they should not block scrolling', () => {
      const options: Record<string, any> = {}
      jest.spyOn(window as any, 'addEventListener').mockImplementation((type: any, listener: any, opts: any) => {
        options[type] = opts
      })

      start()

      for (const type of ['wheel', 'touchstart', 'touchmove']) expect(options[type]).toMatchObject({passive: true})
    })

    test('given auto scroll is stopped twice then nothing should happen', () => {
      start()
      resume()

      stop()
      stop()

      expect(moved(60000)).toBe(0)
    })

    test('given auto scroll is restarted at another speed then only the new speed should apply', () => {
      start(100)
      resume()
      stop()

      start(300)
      resume()

      expect(frames.size).toBe(1)
      expect(moved(1000)).toBeCloseTo(300, 5)
    })
  })

  test('given the document has no scrolling element then the root element should be scrolled', () => {
    delete (document as any).scrollingElement
    const root = scroller()
    jest.spyOn(document, 'documentElement', 'get').mockReturnValue(root as any)

    start()
    resume()
    run(1000)

    expect(root.scrollTop).toBeCloseTo(SPEED, 5)
  })
})
