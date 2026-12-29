import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  deleteSecureItemNative,
  getSecureItemNative,
  isSecureStorageAvailable,
  setSecureItemNative,
} from '../../modules/tieba-cookie-bridge';
import { createTiebaStorage, type KeyValueStorage } from './storageCore';

const asyncKv: KeyValueStorage = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};

const secureKv: KeyValueStorage | undefined = isSecureStorageAvailable
  ? {
      getItem: (key) => getSecureItemNative(key),
      setItem: async (key, value) => {
        const ok = await setSecureItemNative(key, value);
        if (!ok) {
          throw new Error('Secure storage write failed');
        }
      },
      removeItem: async (key) => {
        await deleteSecureItemNative(key);
      },
    }
  : undefined;

export const tiebaStorage = createTiebaStorage(asyncKv, secureKv);
