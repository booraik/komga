// time without anything holding auto scroll before it moves again, in milliseconds
export const AUTO_SCROLL_RESUME_DELAY = 2000

// a longer time between 2 frames is not caught up, so that the viewport never jumps
const MAX_FRAME_DURATION = 100

// what the user does to scroll by themselves
const INTERACTIONS = ['wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'keydown']
const LISTENER_OPTIONS = {capture: true, passive: true}

/**
 * Scrolls the document down at a constant speed, up to its end.
 *
 * Auto scroll is held when it starts, while the user interacts with the page, while the viewport is moved by
 * something else, while the page is hidden, and at the end of the document.
 * It moves again once nothing has been holding it for AUTO_SCROLL_RESUME_DELAY.
 *
 * @param speed in pixels per second
 * @param paused called on each frame, auto scroll is held while it returns true
 * @return the function to call to stop auto scroll
 */
export function startAutoScroll(speed: number, paused: () => boolean): () => void {
  const element = document.scrollingElement || document.documentElement
  // the position to scroll to, which keeps the fraction of pixel the browser may drop
  let position = element.scrollTop
  // the position the browser reported after the last move
  let reported = position
  // the time of the previous frame, when it could move
  let previous: number | undefined
  let resumeAt = 0
  let interacted = true
  let touching = false
  let frame = 0

  const interaction = (event: Event) => {
    interacted = true
    if ('touches' in event) touching = (event as TouchEvent).touches.length > 0
  }

  const step = (now: number) => {
    frame = window.requestAnimationFrame(step)
    const end = element.scrollHeight - element.clientHeight
    // manual scrolling and its momentum, the click zones, or going to another page
    const moved = element.scrollTop !== reported
    if (moved) position = reported = element.scrollTop

    if (moved || interacted || touching || document.hidden || paused() || position >= end) {
      interacted = false
      resumeAt = now + AUTO_SCROLL_RESUME_DELAY
    }
    if (now < resumeAt) {
      previous = undefined
      return
    }
    // the distance only depends on the elapsed time, whatever the frame rate
    if (previous !== undefined) {
      position = Math.min(position + speed * Math.min(now - previous, MAX_FRAME_DURATION) / 1000, end)
      element.scrollTop = position
      reported = element.scrollTop
    }
    previous = now
  }

  INTERACTIONS.forEach(x => window.addEventListener(x, interaction, LISTENER_OPTIONS))
  document.addEventListener('visibilitychange', interaction)
  frame = window.requestAnimationFrame(step)

  return () => {
    window.cancelAnimationFrame(frame)
    INTERACTIONS.forEach(x => window.removeEventListener(x, interaction, LISTENER_OPTIONS))
    document.removeEventListener('visibilitychange', interaction)
  }
}
