import AsyncStorage from '@react-native-async-storage/async-storage';

import { createTiebaStorage } from './storageCore';

export const tiebaStorage = createTiebaStorage({
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
});
