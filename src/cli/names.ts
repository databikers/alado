// a module, DTO, auth or access-control name: letters and digits, words split by '-' or '_' (user-profile)
const nameRegExp: RegExp = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*$/;

/** The words of a name: "user-profile", "user_profile", "userProfile" and "UserProfile" give [user, profile]. */
export function words(name: string): string[] {
  if (!nameRegExp.test(name)) {
    throw new Error(`"${name}" is not a valid name: use letters and digits, words split by "-" (user-profile)`);
  }
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .split(/[-_]/)
    .map((word: string) => word.toLowerCase());
}

export function kebabCase(name: string): string {
  return words(name).join('-');
}

export function pascalCase(name: string): string {
  return words(name)
    .map((word: string) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

export function camelCase(name: string): string {
  const pascal: string = pascalCase(name);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/** A comma-separated option value as a list of names, without empty items and repeats. */
export function nameList(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  const names: string[] = value
    .split(',')
    .map((item: string) => item.trim())
    .filter(Boolean)
    .map(kebabCase);
  return [...new Set(names)];
}
