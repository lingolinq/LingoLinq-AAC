import { helper } from '@ember/component/helper';
import { guidFor } from '@ember/object/internals';

export default helper(([entry]) => guidFor(entry));
