import { MOTION_ICON_GLYPHS } from '../../../packages/design-system/react/motionIconPaths.generated';
import { RI_QUESTION_LINE } from '../../../packages/design-system/react/remixIconPaths.generated';

export function MotionIcon({ name, size = 16 }: { name: string; size?: number }) {
  const glyph = MOTION_ICON_GLYPHS[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      className="motion-icon"
      aria-hidden="true"
      focusable="false"
    >
      {typeof glyph === 'string' ? (
        <path d={glyph} />
      ) : glyph ? (
        glyph.transform ? (
          <g transform={glyph.transform}>
            {glyph.paths.map((node, index) =>
              typeof node === 'string'
                ? <path key={index} d={node} />
                : <path key={index} d={node.d} transform={node.transform} />,
            )}
          </g>
        ) : (
          glyph.paths.map((node, index) =>
            typeof node === 'string'
              ? <path key={index} d={node} />
              : <path key={index} d={node.d} transform={node.transform} />,
          )
        )
      ) : (
        <path d={RI_QUESTION_LINE} />
      )}
    </svg>
  );
}
