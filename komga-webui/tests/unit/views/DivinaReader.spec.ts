import 'jest-canvas-mock'
import {createLocalVue, mount, Wrapper} from '@vue/test-utils'
import {CreateElement} from 'vue'
import Vuex, {Store} from 'vuex'
import _ from 'lodash'
import DivinaReader from '@/views/DivinaReader.vue'
import PagedReader from '@/components/readers/PagedReader.vue'
import {persistedModule} from '@/plugins/persisted-state'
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
        getOneSeries: async () => ({id: 'series1', metadata: {title: 'Series 1', readingDirection: ''}}),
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
    wrapper = await mountReader({}, undefined, {
      'v-bottom-sheet': renderSlot('settings'),
      'v-card': renderSlot('card'),
      'v-card-text': renderSlot('card-text'),
      'v-list': renderSlot('list'),
      'v-list-item': renderSlot('list-item'),
      'v-toolbar': renderNothing,
      'v-subheader': renderNothing,
      'settings-switch': renderNothing,
      'settings-select': settingsSelect,
    })
    const select = wrapper.findAllComponents(settingsSelect).wrappers
      .find(x => x.props('label') === 'bookreader.settings.auto_scroll')!!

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
