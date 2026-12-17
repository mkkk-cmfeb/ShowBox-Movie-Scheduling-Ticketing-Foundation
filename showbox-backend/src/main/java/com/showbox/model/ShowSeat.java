package com.showbox.model;

import jakarta.persistence.*;
import lombok.Data;
import java.time.LocalDateTime;

@Entity
@Table(
    name = "show_seat",
    uniqueConstraints = @UniqueConstraint(columnNames = {"show_schedule_id", "seat_number"})
)
@Data
public class ShowSeat {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "show_schedule_id", nullable = false)
    private Long showScheduleId;

    @Column(name = "seat_number", nullable = false)
    private String seatNumber;

    private String status = "AVAILABLE";
    private LocalDateTime lockedUntil;
    private String lockedBy;

    @Version
    private Long version;
}