import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BoardPayload } from '@shared/types';
import fixture from '../../../../../../docs/screenshots/mock-api.json';
import { officeResidents, buildOfficeLayout } from '../layout';
import { updatePlacements } from '../placement';
import { Scenery } from '../Scenery';
import type { OfficeLayout } from '../preferences';

test.each([
  ['orbital', 'Earth observation window', 'Flight console'],
  ['greenhouse', 'Glass canopy', 'Potting bench'],
  ['arcade', 'Neon skyline', 'Arcade cabinet'],
  ['factory', 'Overhead crane', 'Metal lathe'],
  ['horde', 'Steppe horizon', 'Felt yurt'],
] as const)('%s renders its own environment and furniture', (layout, environment, furniture) => {
  const cards = officeResidents(Object.values((fixture.board as BoardPayload).columns).flatMap(column => column.cards));
  const world = buildOfficeLayout(cards, updatePlacements(new Map(), cards, fixture.board.generated_at), layout as OfficeLayout, 2);
  const html = renderToStaticMarkup(<Scenery layout={layout} world={world} waiting={1} />);
  expect(html).toContain(environment);
  expect(html).toContain(furniture);
  expect(html).toContain('data-zone="meeting"');
  expect(html).toContain('Exit');
});
