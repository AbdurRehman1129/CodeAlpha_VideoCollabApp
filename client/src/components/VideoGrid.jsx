// Lays out video tiles in a grid that adapts to the number of people (1 to 5) and to the
// screen: side by side on a laptop, stacked on a phone held upright.
// The layout rules live in index.css and are selected with data-count.
export default function VideoGrid({ count, children }) {
  return (
    <div className="video-grid" data-count={count > 5 ? 'many' : count}>
      {children}
    </div>
  );
}
