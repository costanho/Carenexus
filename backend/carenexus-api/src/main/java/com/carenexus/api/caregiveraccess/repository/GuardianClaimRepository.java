package com.carenexus.api.caregiveraccess.repository;

import com.carenexus.api.core.model.DependentAccess;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

/**
 * Read-only queries of the administrator's guardian-claim queue (V72): caregiver-created dependants whose guardian
 * authority is pending, verified or rejected. Each list row is {@code [DependentAccess, caregiver User, dependant
 * User, dependant Patient (may be null)]}, oldest claim first (the queue is a work list). Decisions go through
 * CaregiverService.
 */
public interface GuardianClaimRepository extends Repository<DependentAccess, Integer> {

    String SELECT = "SELECT d, cu, pu, pt FROM DependentAccess d "
            + "JOIN User cu ON cu.systemId = d.caregiverSystemId "
            + "JOIN User pu ON pu.systemId = d.patientSystemId "
            + "LEFT JOIN Patient pt ON pt.systemId = d.patientSystemId ";
    String COUNT = "SELECT COUNT(d) FROM DependentAccess d ";
    String ORDER = " ORDER BY d.authorizedDate ASC, d.accessId ASC";

    @Query(value = SELECT + "WHERE d.guardianVerificationStatus = :status" + ORDER,
            countQuery = COUNT + "WHERE d.guardianVerificationStatus = :status")
    Page<Object[]> findByStatus(@Param("status") String status, Pageable pageable);

    @Query(value = SELECT + "WHERE d.guardianVerificationStatus IS NOT NULL" + ORDER,
            countQuery = COUNT + "WHERE d.guardianVerificationStatus IS NOT NULL")
    Page<Object[]> findAllClaims(Pageable pageable);

    @Query(SELECT + "WHERE d.accessId = :accessId")
    List<Object[]> findClaim(@Param("accessId") Integer accessId);

    /** System ids of every active administrator, for the "new guardian claim" notice. */
    @Query("SELECT u.systemId FROM User u WHERE u.role = 'ADMIN' AND u.isActive = true ORDER BY u.userId")
    List<String> findActiveAdminSystemIds();

    Optional<DependentAccess> findById(Integer accessId);
}
