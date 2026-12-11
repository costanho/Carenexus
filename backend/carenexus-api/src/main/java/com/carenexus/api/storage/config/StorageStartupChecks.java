package com.carenexus.api.storage.config;

import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.config.LocalProviderGuard;
import com.carenexus.api.storage.FileScanner;
import com.carenexus.api.storage.FileStorage;
import com.carenexus.api.storage.provider.LocalFileScanner;
import com.carenexus.api.storage.provider.LocalFileStorage;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * Applies scoped production provider approvals and verifies an explicitly mounted local production directory.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class StorageStartupChecks {

    private final LocalProviderGuard localProviderGuard;
    private final EnvironmentInfo environmentInfo;
    private final FileStorage fileStorage;
    private final FileScanner fileScanner;

    @PostConstruct
    void check() {
        localProviderGuard.check("file storage", fileStorage.providerName(), fileStorage instanceof LocalFileStorage);
        localProviderGuard.check("file scanning", fileScanner.providerName(), fileScanner instanceof LocalFileScanner);
        if (fileStorage instanceof LocalFileStorage local) {
            if (environmentInfo.isProduction()) {
                local.requirePersistentRoot();
            }
            local.ensureWritable();
            log.info("File storage: local directory {}", local.root());
        }
        log.info("File storage provider: {}, scanner: {}", fileStorage.providerName(), fileScanner.providerName());
    }
}
