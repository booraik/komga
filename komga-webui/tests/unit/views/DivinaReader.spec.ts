import 'jest-canvas-mock'
import {createLocalVue, mount, Wrapper} from '@vue/test-utils'
import {CreateElement} from 'vue'
import Vuex, {Store} from 'vuex'
import _ from 'lodash'
import DivinaReader from '@/views/DivinaReader.vue'
import PagedReader from '@/components/readers/PagedReader.vue'
import {persistedModule} from '@/plugins/persisted-state'
import {AUTO_SCROLL_RESUME_DELAY} from '@/functions/auto-scroll'
import {PageDto} from '@/types/komga-books'

// the i18n module loads the locales with webpack's require.context
jest.mock('@/i18n', () => ({t: (key: string) => key}))

const localVue = createLocalVue()
localVue.use(Vuex)
localVue.directive('touch', {})

const renderSlot = (cls: string) => ({
  render(this: any, h: CreateElement) {
    return h('div', {class: cls}, this.$slots.default)
  },
})

const renderNothing = {
  render(h: CreateElement) {
    return h()
  },
}

const settingsSelect = {
  props: ['items', 'label', 'value'],
  render(h: CreateElement) {
    return h('div')
  },
}

// renders the content of the settings, with the selects standing in for the real ones
const settingsStubs = {
  'v-bottom-sheet': renderSlot('settings'),
  'v-card': renderSlot('card'),
  'v-card-text': renderSlot('card-text'),
  'v-list': renderSlot('list'),
  'v-list-item': renderSlot('list-item'),
  'v-toolbar': renderNothing,
  'v-subheader': renderNothing,
  'settings-switch': renderNothing,
  'settings-select': settingsSelect,
}

function page(number: number, width: number, height: number): PageDto {
  return {
    number,
    width,
    height,
    fileName: `${number}.jpg`,
    mediaType: 'image/jpeg',
    size: '1 MiB',
  } as PageDto
}

const portrait = (n: number) => page(n, 1000, 1500)
const landscape = (n: number) => page(n, 2000, 1500)

// resolves the promises awaited by the reader, without relying on timers as they are faked
async function flush() {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

async function tick(seconds: number) {
  jest.advanceTimersByTime(seconds * 1000)
  await flush()
}

let store: Store<any>

async function mountReader(
  webreader: Record<string, unknown> = {},
  pages: PageDto[] = [1, 2, 3, 4].map(portrait),
  stubs: Record<string, unknown> = {},
  seriesReadingDirection = '',
): Promise<Wrapper<any>> {
  store = new Vuex.Store({modules: {persistedState: _.cloneDeep(persistedModule)}})
  Object.assign(store.state.persistedState.webreader, {animations: false, ...webreader})

  const wrapper = mount(DivinaReader, {
    localVue,
    store,
    stubs: {
      'v-container': renderSlot('container'),
      'v-carousel': renderSlot('carousel'),
      'v-carousel-item': renderSlot('carousel-item'),
      'v-slide-y-transition': renderNothing,
      'v-slide-y-reverse-transition': renderNothing,
      'v-bottom-sheet': renderNothing,
      'v-snackbar': renderNothing,
      'continuous-reader': renderNothing,
      'thumbnail-explorer-dialog': renderNothing,
      'shortcut-help-dialog': renderNothing,
      ...stubs,
    },
    mocks: {
      $debug: () => undefined,
      $_: _,
      $t: (key: string) => key,
      $i18n: {t: (key: string) => key},
      $vuetify: {rtl: false},
      $route: {name: 'read-book', params: {bookId: 'book1'}, query: {}},
      $router: {replace: jest.fn(), push: jest.fn()},
      $komgaBooks: {
        getBook: async () => ({
          id: 'book1',
          seriesId: 'series1',
          name: 'Book 1',
          oneshot: false,
          metadata: {title: 'Book 1', number: '1'},
        }),
        getBookPages: async () => pages.map(p => ({...p})),
        getBookSiblingNext: async () => ({id: 'book2', media: {}}),
        getBookSiblingPrevious: async () => {
          throw new Error('no previous book')
        },
        updateReadProgress: jest.fn(),
      },
      $komgaSeries: {
        getOneSeries: async () => ({id: 'series1', metadata: {title: 'Series 1', readingDirection: seriesReadingDirection}}),
      },
    },
    propsData: {
      bookId: 'book1',
    },
  })
  await flush()
  return wrapper
}

const reader = (wrapper: Wrapper<any>) => wrapper.findComponent(PagedReader).vm as any

describe('DivinaReader auto scroll', () => {
  let wrapper: Wrapper<any>

  beforeEach(() => {
    jest.useFakeTimers()
    // not implemented in jsdom
    jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  })

  afterEach(() => {
    wrapper?.destroy()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  test('given auto scroll is disabled then the page should not change', async () => {
    wrapper = await mountReader()

    await tick(300)

    expect(wrapper.vm.autoScroll).toBe(0)
    expect(wrapper.vm.page).toBe(1)
    expect(reader(wrapper).carouselPage).toBe(0)
  })

  test('given an interval then the reader should move to the next page after each interval', async () => {
    wrapper = await mountReader()

    wrapper.vm.autoScroll = 5
    await tick(4)
    expect(wrapper.vm.page).toBe(1)

    await tick(1)
    expect(wrapper.vm.page).toBe(2)

    await tick(5)
    expect(wrapper.vm.page).toBe(3)
  })

  test('given the paged reader settings then an interval should be selectable', async () => {
    wrapper = await mountReader({}, undefined, settingsStubs)
    const selects = wrapper.findAllComponents(settingsSelect).wrappers
      .filter(x => x.props('label') === 'bookreader.settings.auto_scroll')
    expect(selects).toHaveLength(1)
    const select = selects[0]

    expect(select.props('value')).toBe(0)
    expect(select.props('items')).toEqual([
      {text: 'bookreader.settings.side_padding_none', value: 0},
      ...[3, 5, 10, 15, 20, 30, 45, 60].map(x => ({text: `${x}s`, value: x})),
    ])

    select.vm.$emit('input', 5)
    await tick(5)

    expect(wrapper.vm.autoScroll).toBe(5)
    expect(wrapper.vm.page).toBe(2)
  })

  test('given an interval is selected then it should be persisted', async () => {
    wrapper = await mountReader()

    wrapper.vm.autoScroll = 10

    expect(store.state.persistedState.webreader.autoScroll).toBe(10)
  })

  test('given a persisted interval then auto scroll should start when the reader opens', async () => {
    wrapper = await mountReader({autoScroll: 3})

    expect(wrapper.vm.autoScroll).toBe(3)
    await tick(3)

    expect(wrapper.vm.page).toBe(2)
  })

  test('given an unknown interval then it should be ignored', async () => {
    wrapper = await mountReader({autoScroll: 5})

    wrapper.vm.autoScroll = 7
    wrapper.vm.autoScroll = undefined

    expect(wrapper.vm.autoScroll).toBe(5)
    expect(store.state.persistedState.webreader.autoScroll).toBe(5)
  })

  test('given auto scroll is turned off then the page should not change anymore', async () => {
    wrapper = await mountReader({autoScroll: 3})
    await tick(3)
    expect(wrapper.vm.page).toBe(2)

    wrapper.vm.autoScroll = 0
    await tick(300)

    expect(wrapper.vm.page).toBe(2)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('given the interval is changed then only the new interval should apply', async () => {
    wrapper = await mountReader({autoScroll: 3})
    await tick(2)

    wrapper.vm.autoScroll = 10
    await tick(9)
    expect(wrapper.vm.page).toBe(1)

    await tick(1)
    expect(wrapper.vm.page).toBe(2)
  })

  test.each(['showToolbars', 'showSettings', 'showExplorer', 'showHelp'])('given %s then auto scroll should wait and restart the countdown afterwards', async (menu) => {
    wrapper = await mountReader({autoScroll: 5})
    await tick(4)

    await wrapper.setData({[menu]: true})
    await tick(60)
    expect(wrapper.vm.page).toBe(1)

    await wrapper.setData({[menu]: false})
    await tick(4)
    expect(wrapper.vm.page).toBe(1)

    await tick(1)
    expect(wrapper.vm.page).toBe(2)
  })

  test('given another blocking overlay then auto scroll should wait', async () => {
    wrapper = await mountReader({autoScroll: 5})
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay v-overlay--active'
    document.body.appendChild(overlay)

    await tick(60)
    expect(wrapper.vm.page).toBe(1)

    overlay.remove()
    await tick(5)
    expect(wrapper.vm.page).toBe(2)
  })

  test('given the tab is hidden then auto scroll should wait', async () => {
    wrapper = await mountReader({autoScroll: 5})
    const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)

    await tick(60)
    expect(wrapper.vm.page).toBe(1)

    hidden.mockReturnValue(false)
    await tick(5)
    expect(wrapper.vm.page).toBe(2)
  })

  test('given the page is turned manually then the countdown should restart', async () => {
    wrapper = await mountReader({autoScroll: 5})
    await tick(4)

    reader(wrapper).next()
    await flush()
    expect(wrapper.vm.page).toBe(2)

    await tick(4)
    expect(wrapper.vm.page).toBe(2)

    await tick(1)
    expect(wrapper.vm.page).toBe(3)
  })

  test('given the last page then auto scroll should stay on it without jumping to the next book', async () => {
    wrapper = await mountReader({autoScroll: 3})

    await tick(9)
    expect(wrapper.vm.page).toBe(4)

    await tick(300)

    expect(wrapper.vm.page).toBe(4)
    expect(wrapper.vm.jumpToNextBook).toBe(false)
    expect(wrapper.vm.$router.push).not.toHaveBeenCalled()
  })

  test('given split 2 pages then each half should be shown for the interval', async () => {
    wrapper = await mountReader({autoScroll: 3, paged: {scale: '', pageLayout: '', splitLandscapePages: true}}, [portrait(1), landscape(2), portrait(3)])
    const shown = () => [reader(wrapper).carouselPage, wrapper.vm.page]
    expect(reader(wrapper).slidesCount).toBe(4)
    expect(shown()).toEqual([0, 1])

    await tick(3)
    expect(shown()).toEqual([1, 2])

    await tick(3)
    expect(shown()).toEqual([2, 2])

    await tick(3)
    expect(shown()).toEqual([3, 3])
  })

  test('given the webtoon reader then auto scroll should do nothing', async () => {
    wrapper = await mountReader({autoScroll: 3, readingDirection: 'WEBTOON'})
    expect(wrapper.vm.continuousReader).toBe(true)

    await tick(300)

    expect(wrapper.vm.page).toBe(1)
    expect(wrapper.vm.jumpToNextBook).toBe(false)
  })

  test('given the reader is closed then the timer should be cleared', async () => {
    wrapper = await mountReader({autoScroll: 3})
    await tick(1)
    expect(jest.getTimerCount()).toBe(1)

    wrapper.destroy()

    expect(jest.getTimerCount()).toBe(0)
  })
})

describe('DivinaReader webtoon auto scroll', () => {
  let wrapper: Wrapper<any>
  // jsdom does not do any layout: stands in for the scrolling element of the document
  let viewport: { scrollTop: number, scrollHeight: number, clientHeight: number }

  const webtoon = (autoScroll?: number, webreader: Record<string, unknown> = {}) => ({
    readingDirection: 'WEBTOON',
    continuous: {scale: '', padding: '', margin: '', ...(autoScroll === undefined ? {} : {autoScroll})},
    ...webreader,
  })

  // auto scroll moves again once the delay has elapsed, and a first frame has been rendered
  const resume = () => tick(AUTO_SCROLL_RESUME_DELAY / 1000 + 0.1)

  async function moved(seconds: number): Promise<number> {
    const from = viewport.scrollTop
    await tick(seconds)
    return viewport.scrollTop - from
  }

  // the distance is checked within 2 frames, as the frames are not aligned with the measured duration
  function expectSpeed(distance: number, seconds: number, speed: number) {
    expect(Math.abs(distance - seconds * speed)).toBeLessThanOrEqual(speed * 0.032)
  }

  // auto scroll does not move for the delay, then moves at the given speed
  async function expectResume(speed: number) {
    expect(await moved(AUTO_SCROLL_RESUME_DELAY / 1000 - 0.1)).toBe(0)
    await tick(0.2)
    expectSpeed(await moved(2), 2, speed)
  }

  beforeEach(() => {
    jest.useFakeTimers()
    // not implemented in jsdom
    jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    viewport = {scrollTop: 0, scrollHeight: 100000, clientHeight: 1000}
    Object.defineProperty(document, 'scrollingElement', {configurable: true, value: viewport})
  })

  afterEach(() => {
    wrapper?.destroy()
    jest.useRealTimers()
    jest.restoreAllMocks()
    delete (document as any).scrollingElement
  })

  test('given auto scroll is disabled then the viewport should not move', async () => {
    wrapper = await mountReader(webtoon())

    expect(persistedModule.state.webreader.continuous.autoScroll).toBe(0)
    expect(wrapper.vm.continuousAutoScroll).toBe(0)
    expect(await moved(300)).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('given settings persisted before the speed existed then auto scroll should be disabled', async () => {
    wrapper = await mountReader(webtoon(undefined))

    expect(store.state.persistedState.webreader.continuous.autoScroll).toBeUndefined()
    expect(wrapper.vm.continuousAutoScroll).toBe(0)
    expect(await moved(300)).toBe(0)
  })

  test('given the webtoon reader settings then a speed should be selectable after the other webtoon settings', async () => {
    wrapper = await mountReader(webtoon(), undefined, settingsStubs)
    const selects = wrapper.findAllComponents(settingsSelect).wrappers

    expect(selects.map(x => x.props('label'))).toEqual([
      'bookreader.settings.reading_mode',
      'bookreader.settings.background_color',
      'bookreader.settings.scale_type',
      'bookreader.settings.side_padding',
      'bookreader.settings.page_margin',
      'bookreader.settings.auto_scroll',
    ])
    const select = selects[selects.length - 1]
    expect(select.props('value')).toBe(0)
    expect(select.props('items')).toEqual([
      {text: 'bookreader.settings.side_padding_none', value: 0},
      ...[25, 50, 75, 100, 150, 200, 300, 400, 600].map(x => ({text: `${x} px/s`, value: x})),
    ])

    select.vm.$emit('input', 100)
    await flush()
    await resume()

    expect(wrapper.vm.continuousAutoScroll).toBe(100)
    expect(select.props('value')).toBe(100)
    expectSpeed(await moved(2), 2, 100)
  })

  test('given a speed is selected then it should be persisted apart from the interval of the paged reader', async () => {
    wrapper = await mountReader(webtoon())

    wrapper.vm.continuousAutoScroll = 150

    expect(store.state.persistedState.webreader.continuous.autoScroll).toBe(150)
    expect(store.state.persistedState.webreader.autoScroll).toBe(0)
    expect(wrapper.vm.autoScroll).toBe(0)
  })

  test.each([25, 200, 600])('given a persisted speed of %s then the viewport should scroll down at that speed when the reader opens', async (speed) => {
    wrapper = await mountReader(webtoon(speed))

    expect(wrapper.vm.continuousAutoScroll).toBe(speed)
    await expectResume(speed)
    expect(wrapper.vm.page).toBe(1)
  })

  test('given an unknown speed then it should be ignored', async () => {
    wrapper = await mountReader(webtoon(100))

    // 5 is an interval of the paged reader
    wrapper.vm.continuousAutoScroll = 5
    wrapper.vm.continuousAutoScroll = -100
    wrapper.vm.continuousAutoScroll = undefined

    expect(wrapper.vm.continuousAutoScroll).toBe(100)
    expect(store.state.persistedState.webreader.continuous.autoScroll).toBe(100)
  })

  test('given auto scroll is turned off then the viewport should not move anymore', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    expect(await moved(2)).toBeGreaterThan(0)

    wrapper.vm.continuousAutoScroll = 0
    await flush()

    expect(await moved(300)).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('given the speed is changed then only the new speed should apply', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()

    wrapper.vm.continuousAutoScroll = 300
    await flush()

    await expectResume(300)
    expect(jest.getTimerCount()).toBe(1)
  })

  test.each(['showToolbars', 'showSettings', 'showExplorer', 'showHelp'])('given %s then auto scroll should wait, and resume after the delay', async (menu) => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    expect(await moved(2)).toBeGreaterThan(0)

    await wrapper.setData({[menu]: true})
    expect(await moved(60)).toBe(0)

    await wrapper.setData({[menu]: false})
    await expectResume(100)
  })

  test('given another blocking overlay then auto scroll should wait, and resume after the delay', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay v-overlay--active'
    document.body.appendChild(overlay)

    expect(await moved(60)).toBe(0)

    overlay.remove()
    await expectResume(100)
  })

  test('given an overlay that does not block the reader then auto scroll should not wait', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay v-overlay--absolute v-overlay--active'
    document.body.appendChild(overlay)

    expectSpeed(await moved(2), 2, 100)

    overlay.remove()
  })

  test('given the tab is hidden then auto scroll should wait, and resume after the delay', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)

    expect(await moved(60)).toBe(0)

    hidden.mockReturnValue(false)
    await expectResume(100)
  })

  test.each(['wheel', 'keydown', 'mousedown'])('given a %s event then auto scroll should wait, and resume after the delay', async (type) => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    expect(await moved(2)).toBeGreaterThan(0)

    window.dispatchEvent(new Event(type))

    await expectResume(100)
  })

  test('given a finger is on the screen then auto scroll should wait until the delay after it is lifted', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()

    window.dispatchEvent(Object.assign(new Event('touchstart'), {touches: [{}]}))
    expect(await moved(60)).toBe(0)

    window.dispatchEvent(Object.assign(new Event('touchend'), {touches: []}))
    await expectResume(100)
  })

  test('given the user scrolls then auto scroll should resume from the new position', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    await tick(2)

    viewport.scrollTop = 50000

    expect(await moved(AUTO_SCROLL_RESUME_DELAY / 1000 - 0.1)).toBe(0)
    await tick(0.2)
    expectSpeed(await moved(2), 2, 100)
    expect(viewport.scrollTop).toBeGreaterThan(50000)
  })

  test('given the end of the book then auto scroll should stay there without jumping to the next book', async () => {
    viewport.scrollHeight = 1300
    wrapper = await mountReader(webtoon(600))

    await tick(300)

    expect(viewport.scrollTop).toBe(300)
    expect(wrapper.vm.jumpToNextBook).toBe(false)
    expect(wrapper.vm.$router.push).not.toHaveBeenCalled()
  })

  test('given the reading mode is changed to paged then the viewport should not be scrolled anymore', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    expect(await moved(2)).toBeGreaterThan(0)
    const removed = jest.spyOn(window, 'removeEventListener')

    wrapper.vm.readingDirection = 'LEFT_TO_RIGHT'
    await flush()

    expect(wrapper.vm.continuousReader).toBe(false)
    expect(await moved(300)).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    expect(removed.mock.calls.map(x => x[0])).toEqual(expect.arrayContaining(['wheel', 'touchstart', 'touchend', 'mousedown', 'keydown']))
    expect(store.state.persistedState.webreader.continuous.autoScroll).toBe(100)
  })

  test('given the reading mode is changed back to webtoon then auto scroll should start again', async () => {
    wrapper = await mountReader(webtoon(100))
    wrapper.vm.readingDirection = 'LEFT_TO_RIGHT'
    await flush()
    expect(await moved(300)).toBe(0)

    wrapper.vm.readingDirection = 'WEBTOON'
    await flush()

    await expectResume(100)
    expect(jest.getTimerCount()).toBe(1)
  })

  test('given the series is a webtoon then auto scroll should apply without the reading mode being persisted', async () => {
    wrapper = await mountReader(webtoon(100, {readingDirection: 'LEFT_TO_RIGHT'}), undefined, {}, 'WEBTOON')

    expect(wrapper.vm.continuousReader).toBe(true)
    expect(store.state.persistedState.webreader.readingDirection).toBe('LEFT_TO_RIGHT')
    await expectResume(100)
  })

  test('given the paged reader then only its interval should apply', async () => {
    wrapper = await mountReader(webtoon(600, {readingDirection: 'LEFT_TO_RIGHT', autoScroll: 3}))
    expect(wrapper.vm.continuousReader).toBe(false)

    await tick(3)
    expect(wrapper.vm.page).toBe(2)

    await tick(3)
    expect(wrapper.vm.page).toBe(3)
    expect(viewport.scrollTop).toBe(0)
    // the interval of the paged reader
    expect(jest.getTimerCount()).toBe(1)
  })

  test('given the reader is closed then auto scroll should be stopped', async () => {
    wrapper = await mountReader(webtoon(100))
    await resume()
    expect(await moved(2)).toBeGreaterThan(0)
    expect(jest.getTimerCount()).toBe(1)
    const removed = jest.spyOn(window, 'removeEventListener')

    wrapper.destroy()

    expect(jest.getTimerCount()).toBe(0)
    expect(removed.mock.calls.map(x => x[0])).toEqual(expect.arrayContaining(['wheel', 'touchstart', 'touchend', 'mousedown', 'keydown']))
    expect(await moved(300)).toBe(0)
  })
})
