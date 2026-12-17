package com.showbox.service;

import com.showbox.model.ShowSeat;
import com.showbox.repository.ShowSeatRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Service
public class SeatLockService {

    @Autowired
    private ShowSeatRepository showSeatRepository;

    // 1. Lock a seat for 5 minutes
    @Transactional
    public boolean lockSeat(Long showId, String seatNumber, String userEmail) {
        Optional<ShowSeat> seatOpt = showSeatRepository.findByShowScheduleIdAndSeatNumber(showId, seatNumber);
        ShowSeat seat;

        if (seatOpt.isPresent()) {
            seat = seatOpt.get();

            // Never allow locking an already BOOKED seat
            if ("BOOKED".equals(seat.getStatus())) {
                return false;
            }

            // Reject if currently LOCKED by another user and NOT expired
            if ("LOCKED".equals(seat.getStatus()) &&
                seat.getLockedUntil() != null &&
                seat.getLockedUntil().isAfter(LocalDateTime.now()) &&
                !userEmail.equals(seat.getLockedBy())) {
                return false;
            }
        } else {
            seat = new ShowSeat();
            seat.setShowScheduleId(showId);
            seat.setSeatNumber(seatNumber);
        }

        seat.setStatus("LOCKED");
        seat.setLockedBy(userEmail);
        seat.setLockedUntil(LocalDateTime.now().plusMinutes(5));
        showSeatRepository.save(seat);
        return true;
    }

    // 2. Unlock a seat (if the user manually deselects it)
    @Transactional
    public void unlockSeat(Long showId, String seatNumber, String userEmail) {
        Optional<ShowSeat> seatOpt = showSeatRepository.findByShowScheduleIdAndSeatNumber(showId, seatNumber);
        if (seatOpt.isPresent()) {
            ShowSeat seat = seatOpt.get();
            if (userEmail.equals(seat.getLockedBy()) && "LOCKED".equals(seat.getStatus())) {
                seat.setStatus("AVAILABLE");
                seat.setLockedBy(null);
                seat.setLockedUntil(null);
                showSeatRepository.save(seat);
            }
        }
    }

    // 3. Background Job: Auto-release expired seats every 60 seconds
    @Scheduled(fixedRate = 60000)
    @Transactional
    public void releaseExpiredLocks() {
        List<ShowSeat> allSeats = showSeatRepository.findAll();
        LocalDateTime now = LocalDateTime.now();

        for (ShowSeat seat : allSeats) {
            if ("LOCKED".equals(seat.getStatus()) &&
                seat.getLockedUntil() != null &&
                seat.getLockedUntil().isBefore(now)) {
                seat.setStatus("AVAILABLE");
                seat.setLockedBy(null);
                seat.setLockedUntil(null);
                showSeatRepository.save(seat);
                System.out.println("System automatically released expired lock for seat: " + seat.getSeatNumber());
            }
        }
    }

    // 4. Verify user still owns active, unexpired locks for all requested seats
    public boolean areSeatsLockedByUser(Long showId, List<String> seatNumbers, String userEmail) {
        if (seatNumbers == null || seatNumbers.isEmpty() || userEmail == null) {
            return false;
        }

        LocalDateTime now = LocalDateTime.now();
        for (String s : seatNumbers) {
            Optional<ShowSeat> seatOpt = showSeatRepository.findByShowScheduleIdAndSeatNumber(showId, s.trim());
            if (seatOpt.isEmpty()) return false;

            ShowSeat seat = seatOpt.get();
            boolean valid = "LOCKED".equals(seat.getStatus())
                    && userEmail.equals(seat.getLockedBy())
                    && seat.getLockedUntil() != null
                    && seat.getLockedUntil().isAfter(now);

            if (!valid) {
                return false;
            }
        }
        return true;
    }
}