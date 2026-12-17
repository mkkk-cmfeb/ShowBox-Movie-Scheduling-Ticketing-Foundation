package com.showbox.controller;

import com.showbox.model.ShowSeat;
import com.showbox.model.Ticket;
import com.showbox.repository.ShowSeatRepository;
import com.showbox.repository.TicketRepository;
import com.showbox.service.TicketEmailService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/Bookings")
@CrossOrigin(origins = "*")
public class TicketController {

    @Autowired
    private TicketRepository ticketRepository;

    @Autowired
    private ShowSeatRepository showSeatRepository;

    @Autowired
    private TicketEmailService ticketEmailService;

    @PostMapping
    @Transactional
    public ResponseEntity<?> bookTicket(@RequestBody Ticket ticket) {
        if (ticket.getSeats() == null || ticket.getSeats().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "No seats provided."));
        }
        if (ticket.getUserEmail() == null || ticket.getShowScheduleId() == null) {
            return ResponseEntity.badRequest().body(Map.of("message", "Missing user or show details."));
        }

        String[] seatArray = ticket.getSeats().split(",");
        List<ShowSeat> seatsToBook = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now();

        // 1. Validate EVERY seat BEFORE saving the ticket
        for (String s : seatArray) {
            String seatNum = s.trim();
            if (seatNum.isEmpty()) continue;

            Optional<ShowSeat> seatOpt = showSeatRepository.findByShowScheduleIdAndSeatNumber(
                ticket.getShowScheduleId(), seatNum
            );

            if (seatOpt.isEmpty()) {
                return ResponseEntity.status(409).body(
                    Map.of("message", "Seat " + seatNum + " is not locked. Booking rejected.")
                );
            }

            ShowSeat seat = seatOpt.get();

            // Must still be LOCKED, owned by this exact user, and NOT expired
            boolean isValidLock = "LOCKED".equals(seat.getStatus())
                    && ticket.getUserEmail().equals(seat.getLockedBy())
                    && seat.getLockedUntil() != null
                    && seat.getLockedUntil().isAfter(now);

            if (!isValidLock) {
                return ResponseEntity.status(409).body(
                    Map.of("message", "Seat " + seatNum + " lock expired or was booked by another user. Refund will be initiated.")
                );
            }

            seatsToBook.add(seat);
        }

        // 2. Convert all verified seats from LOCKED to BOOKED
        for (ShowSeat seat : seatsToBook) {
            seat.setStatus("BOOKED");
            seat.setLockedUntil(null);
            showSeatRepository.save(seat);
        }

        // 3. Save the ticket only after all seats are secured
        if (ticket.getStatus() == null || ticket.getStatus().isEmpty()) {
            ticket.setStatus("CONFIRMED");
        }
        Ticket savedTicket = ticketRepository.save(ticket);

        // 4. Send confirmation email asynchronously
        ticketEmailService.sendTicketConfirmation(savedTicket);

        return ResponseEntity.ok(savedTicket);
    }

    @GetMapping("/user/{email}")
    public ResponseEntity<List<Ticket>> getUserTickets(@PathVariable String email) {
        List<Ticket> userTickets = ticketRepository.findByUserEmail(email);
        return ResponseEntity.ok(userTickets);
    }

    @GetMapping("/show/{showId}")
    public ResponseEntity<List<Ticket>> getShowTickets(@PathVariable Long showId) {
        List<Ticket> showTickets = ticketRepository.findByShowScheduleId(showId);
        return ResponseEntity.ok(showTickets);
    }
}