// Ordena los fragments ya persistidos como los devuelve el servidor
// (createdAt descendente) sin mover de su sitio a los que aún no se crearon.
export type OrderableFragment = {
  createdAt: string | null;
};

type PersistedFragment<Fragment extends OrderableFragment> = Fragment & {
  createdAt: string;
};

function isPersisted<Fragment extends OrderableFragment>(
  fragment: Fragment,
): fragment is PersistedFragment<Fragment> {
  return fragment.createdAt !== null;
}

export function reconcileFragmentOrder<Fragment extends OrderableFragment>(
  fragments: Fragment[],
): Fragment[] {
  const persisted = fragments
    .filter((fragment) => isPersisted(fragment))
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt));

  let persistedIndex = 0;
  return fragments.map((fragment) =>
    isPersisted(fragment) ? persisted[persistedIndex++] : fragment,
  );
}
