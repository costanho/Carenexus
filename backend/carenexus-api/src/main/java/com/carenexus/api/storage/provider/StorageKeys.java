package com.carenexus.api.storage.provider;

import com.carenexus.api.storage.StorageException;

import java.util.regex.Pattern;

final class StorageKeys {

    private static final int MAX_KEY_LENGTH = 300;
    private static final Pattern KEY_SEGMENT = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]*$");

    private StorageKeys() {
    }

    static String validated(String key) {
        if (key == null || key.isEmpty() || key.length() > MAX_KEY_LENGTH) {
            throw new StorageException("Invalid storage key");
        }
        for (String segment : key.split("/", -1)) {
            if (!KEY_SEGMENT.matcher(segment).matches() || segment.endsWith(".tmp")) {
                throw new StorageException("Invalid storage key");
            }
        }
        return key;
    }
}
