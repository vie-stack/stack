/** A part of the screen nobody needs at the start: it is loaded when it is asked for. */
export function More(props: { version: string }) {
  return <p class="more">This part of v{props.version} was loaded when you pressed More.</p>;
}
