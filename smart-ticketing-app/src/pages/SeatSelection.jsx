import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { API_BASE } from '../config';

// Helper to dynamically load the Razorpay checkout script
const loadRazorpayScript = () => {
  if (window.Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

function SeatSelection() {
  const { showId } = useParams();
  const navigate = useNavigate();
  const razorpayRef = useRef(null);

  const [schedule, setSchedule] = useState(null);
  const [movie, setMovie] = useState(null);
  const [theatre, setTheatre] = useState(null);

  const [selectedSeats, setSelectedSeats] = useState([]);
  const [bookedSeats, setBookedSeats] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [timeLeft, setTimeLeft] = useState(300);

  const MAX_SEATS = 6;

  // Get the logged-in user to track who owns the locks
  const userStr = localStorage.getItem("user");
  const loggedInUser = userStr ? JSON.parse(userStr) : null;

  useEffect(() => {
    const fetchShowDetails = async () => {
      try {
        // Fetch BOTH permanent bookings AND temporary locks
        const [schedulesRes, moviesRes, theatresRes, ticketsRes, locksRes] = await Promise.all([
          fetch(`${API_BASE}/ShowSchedules`),
          fetch(`${API_BASE}/Movies`),
          fetch(`${API_BASE}/Theatres`),
          fetch(`${API_BASE}/Bookings/show/${showId}`),
          fetch(`${API_BASE}/Seats/locked/${showId}`)
        ]);

        if (schedulesRes.ok && moviesRes.ok && theatresRes.ok) {
          const schedules = await schedulesRes.json();
          const movies = await moviesRes.json();
          const theatres = await theatresRes.json();

          let unavailableSeats = [];

          // 1. Extract permanently booked seats
          if (ticketsRes.ok) {
            const tickets = await ticketsRes.json();
            tickets.forEach(ticket => {
              if (ticket.seats) {
                const seats = ticket.seats.split(',').map(s => s.trim()).filter(Boolean);
                unavailableSeats = [...unavailableSeats, ...seats];
              }
            });
          }

          // 2. Extract actively locked or booked seats held by OTHER users
          if (locksRes.ok) {
            const locks = await locksRes.json();
            const now = new Date();
            locks.forEach(lock => {
              const isBooked = lock.status === 'BOOKED';
              const isActiveOtherLock =
                lock.status === 'LOCKED' &&
                lock.lockedBy !== loggedInUser?.email &&
                (!lock.lockedUntil || new Date(lock.lockedUntil) > now);

              if ((isBooked || isActiveOtherLock) && !unavailableSeats.includes(lock.seatNumber)) {
                unavailableSeats.push(lock.seatNumber);
              }
            });
          }

          setBookedSeats(unavailableSeats);

          const currentSchedule = schedules.find(s => s.id.toString() === showId.toString());
          if (currentSchedule) {
            setSchedule(currentSchedule);
            setMovie(movies.find(m => m.id === currentSchedule.movieId));
            setTheatre(theatres.find(t => t.id === currentSchedule.theatreId));
          }
        }
      } catch (error) {
        console.error("Failed to load seat map data:", error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchShowDetails();
  }, [showId, loggedInUser?.email]);

  // Countdown timer: ticks every second while seats are selected
  useEffect(() => {
    if (selectedSeats.length === 0) {
      setTimeLeft(300);
      return;
    }

    const timer = setInterval(() => {
      setTimeLeft(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [selectedSeats.length]);

  // Auto-close Razorpay popup and release selection when timer hits 0
  useEffect(() => {
    if (selectedSeats.length > 0 && timeLeft === 0) {
      if (razorpayRef.current) {
        razorpayRef.current.close();
        razorpayRef.current = null;
      }
      alert("Your 5-minute reservation window has expired. Seats have been released.");
      setSelectedSeats([]);
    }
  }, [timeLeft, selectedSeats.length]);

  const seatLayout = [
    { tier: 'Premium', priceKey: 'premiumPrice', rows: ['A', 'B'] },
    { tier: 'Executive', priceKey: 'executivePrice', rows: ['C', 'D', 'E', 'F'] },
    { tier: 'Normal', priceKey: 'normalPrice', rows: ['G', 'H', 'I', 'J'] }
  ];
  const seatsPerRow = 12;

  // Communicates with Java to physically lock/unlock the seat
  const toggleSeat = async (seatId, price) => {
    if (bookedSeats.includes(seatId)) return;

    if (!loggedInUser) {
      alert("Session expired. Please log in to book tickets.");
      navigate('/auth');
      return;
    }

    const isSelected = selectedSeats.find(s => s.id === seatId);

    if (isSelected) {
      // UNLOCK LOGIC
      try {
        await fetch(`${API_BASE}/Seats/unlock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ showId: showId.toString(), seatNumber: seatId, userEmail: loggedInUser.email })
        });
        setSelectedSeats(prev => prev.filter(s => s.id !== seatId));
      } catch (e) {
        console.error("Failed to unlock seat", e);
      }
    } else {
      // LOCK LOGIC
      if (selectedSeats.length >= MAX_SEATS) {
        alert(`You can only select a maximum of ${MAX_SEATS} seats per transaction.`);
        return;
      }

      try {
        const response = await fetch(`${API_BASE}/Seats/lock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ showId: showId.toString(), seatNumber: seatId, userEmail: loggedInUser.email })
        });

        if (response.ok) {
          setSelectedSeats(prev => [...prev, { id: seatId, price }]);
        } else {
          alert("Sorry, this seat was just taken by another user. Please choose another.");
          setBookedSeats(prev => [...prev, seatId]);
        }
      } catch (e) {
        console.error("Network error locking seat", e);
        alert("Could not connect to the server.");
      }
    }
  };

  const calculateTotal = () => {
    return selectedSeats.reduce((total, seat) => total + seat.price, 0);
  };

  const handleProceedToPayment = async () => {
    if (selectedSeats.length === 0) {
      alert("Please select at least one seat to proceed.");
      return;
    }
    if (!loggedInUser) {
      alert("Session expired. Please log in.");
      navigate('/auth');
      return;
    }

    const razorpayKey = import.meta.env.VITE_RAZORPAY_KEY_ID;
    if (!razorpayKey) {
      alert("Razorpay Key ID is missing. Check VITE_RAZORPAY_KEY_ID in .env.");
      return;
    }

    const totalAmount = calculateTotal();

    try {
      // 1. Load the Razorpay Script
      const res = await loadRazorpayScript();
      if (!res) {
        alert("Failed to load Razorpay SDK. Check your internet connection.");
        return;
      }

      // 2. Ask Java to verify active locks AND create a Razorpay Order
      const orderResponse = await fetch(`${API_BASE}/payment/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: totalAmount,
          showId: parseInt(showId),
          seats: selectedSeats.map(s => s.id),
          userEmail: loggedInUser.email
        })
      });

      const orderData = await orderResponse.json();
      if (!orderResponse.ok) {
        alert(orderData.error || "Your seat reservation has expired. Please select seats again.");
        window.location.reload();
        return;
      }

      const formattedTime = schedule.showTime.includes('T')
        ? schedule.showTime.split('T')[1].substring(0, 5)
        : schedule.showTime.substring(0, 5);

      // 3. Configure the Razorpay Popup with built-in timeout synced to remaining lock time
      const options = {
        key: razorpayKey,
        amount: orderData.amount,
        currency: orderData.currency,
        timeout: Math.max(timeLeft, 1),
        name: "Smart Ticketing System",
        description: `${movie?.title || 'Movie'} - ${selectedSeats.length} Tickets`,
        order_id: orderData.id,
        handler: async function (response) {
          razorpayRef.current = null;

          // 4. Save the ticket only if backend confirms locks are still valid
          const ticketPayload = {
            userEmail: loggedInUser.email,
            showScheduleId: parseInt(showId),
            movieTitle: movie?.title,
            theatreName: theatre?.name,
            showDate: schedule.showDate,
            showTime: formattedTime,
            seats: selectedSeats.map(s => s.id).join(', '),
            totalAmount: totalAmount,
            status: "CONFIRMED"
          };

          try {
            const bookingResponse = await fetch(`${API_BASE}/Bookings`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(ticketPayload)
            });

            if (bookingResponse.ok) {
              alert(`Payment Successful! Payment ID: ${response.razorpay_payment_id}`);
              navigate('/my-tickets-qr');
            } else {
              const errData = await bookingResponse.json().catch(() => ({}));
              alert(errData.message || errData.error || "Seat lock expired during payment. Refund will be initiated.");
              window.location.reload();
            }
          } catch (error) {
            console.error("Booking error:", error);
            alert("Payment captured, but ticket generation failed. Contact support.");
          }
        },
        modal: {
          ondismiss: function () {
            razorpayRef.current = null;
          }
        },
        prefill: {
          name: loggedInUser.name,
          email: loggedInUser.email,
        },
        theme: {
          color: "#F84464"
        }
      };

      // Open the payment popup and keep a ref so timer can force-close it
      const paymentObject = new window.Razorpay(options);
      razorpayRef.current = paymentObject;
      paymentObject.open();

    } catch (error) {
      console.error("Payment initialization error:", error);
      alert("Could not initialize payment gateway.");
    }
  };

  const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  if (isLoading) return <h2 style={{ textAlign: 'center', marginTop: '100px' }}>Loading seat map...</h2>;
  if (!schedule) return <h2 style={{ textAlign: 'center', marginTop: '100px', color: 'red' }}>Show not found!</h2>;

  const displayTime = schedule.showTime.includes('T')
    ? schedule.showTime.split('T')[1].substring(0, 5)
    : schedule.showTime.substring(0, 5);

  return (
    <div style={{ backgroundColor: '#f4f4f5', minHeight: '100vh', paddingBottom: '100px' }}>

      <div style={styles.headerBar}>
        <div style={{ maxWidth: '1000px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: '0 0 5px 0', color: '#2c3e50', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '70vw' }}>{movie?.title}</h2>
            <p style={{ margin: 0, color: '#7f8c8d', fontSize: '0.9rem' }}>
              {theatre?.name} | {schedule.showDate} | {displayTime}
            </p>
          </div>
          <button onClick={() => navigate(-1)} style={styles.backBtn}>Change Time</button>
        </div>
      </div>

      <div style={{ maxWidth: '1000px', margin: '40px auto', padding: '0 20px' }}>

        <div style={styles.screenContainer}>
          <div style={styles.screen}></div>
          <p style={styles.screenText}>All eyes this way</p>
        </div>

        <div style={styles.seatGrid}>
          {seatLayout.map((category) => (
            <div key={category.tier} style={{ marginBottom: '30px', width: '100%' }}>
              <div style={styles.categoryHeader}>
                <span>{category.tier}</span>
                <span>₹ {schedule[category.priceKey]}</span>
              </div>
              <hr style={{ border: 'none', borderTop: '1px solid #ddd', marginBottom: '20px' }} />

              {category.rows.map(rowLabel => (
                <div key={rowLabel} style={styles.row}>
                  <span style={styles.rowLabel}>{rowLabel}</span>
                  <div style={styles.seats}>
                    {[...Array(seatsPerRow)].map((_, index) => {
                      const seatNum = index + 1;
                      const seatId = `${rowLabel}${seatNum}`;

                      const isSelected = selectedSeats.some(s => s.id === seatId);
                      const isBooked = bookedSeats.includes(seatId);

                      let currentStyle = styles.seatAvailable;
                      if (isBooked) currentStyle = styles.seatBooked;
                      else if (isSelected) currentStyle = styles.seatSelected;

                      return (
                        <button
                          key={seatId}
                          onClick={() => toggleSeat(seatId, schedule[category.priceKey])}
                          style={currentStyle}
                          disabled={isBooked}
                          title={isBooked ? 'Already Booked or Locked' : `${seatId} - ₹${schedule[category.priceKey]}`}
                        >
                          {seatNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {selectedSeats.length > 0 && (
        <div style={styles.bottomBar}>
          <div style={{ maxWidth: '1000px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <p style={{ margin: '0 0 5px 0', color: '#fff', fontSize: '1.2rem' }}>
                {selectedSeats.length} Ticket(s) Selected
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                <p style={{ margin: 0, color: '#bdc3c7', fontSize: '0.9rem' }}>
                  {selectedSeats.map(s => s.id).join(', ')}
                </p>
                <span style={styles.timerBadge}>
                  {formatTime(timeLeft)}
                </span>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
              <h2 style={{ margin: 0, color: '#fff' }}>Total: ₹{calculateTotal()}</h2>
              <div style={{ textAlign: 'right' }}>
                <button onClick={handleProceedToPayment} style={styles.payBtn}>
                  Proceed to Pay
                </button>
                <p style={{ margin: '4px 0 0 0', color: '#bdc3c7', fontSize: '0.72rem' }}>
                  Test Mode — no real money charged
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

const styles = {
  headerBar: { backgroundColor: 'white', padding: '15px 20px', boxShadow: '0 2px 10px rgba(0,0,0,0.05)', position: 'sticky', top: 0, zIndex: 10 },
  backBtn: { padding: '8px 15px', border: '1px solid #e74c3c', color: '#e74c3c', backgroundColor: 'transparent', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold' },
  screenContainer: { textAlign: 'center', marginBottom: '40px', marginTop: '10px' },
  screen: { height: '5px', backgroundColor: '#bdc3c7', borderRadius: '50%', boxShadow: '0 15px 20px rgba(0,0,0,0.1)', transform: 'rotateX(-45deg)' },
  screenText: { color: '#95a5a6', fontSize: '0.8rem', marginTop: '10px', textTransform: 'uppercase', letterSpacing: '2px' },
  seatGrid: { display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: 'white', padding: '30px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)', overflowX: 'auto' },
  categoryHeader: { display: 'flex', justifyContent: 'space-between', color: '#7f8c8d', fontSize: '0.9rem', fontWeight: 'bold', textTransform: 'uppercase' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '10px', gap: '15px', minWidth: 'max-content' },
  rowLabel: { width: '20px', color: '#95a5a6', fontWeight: 'bold', textAlign: 'center' },
  seats: { display: 'flex', gap: '8px' },
  seatAvailable: { width: '30px', height: '30px', backgroundColor: 'white', border: '1px solid #2ecc71', borderRadius: '5px 5px 10px 10px', cursor: 'pointer', color: '#2ecc71', fontSize: '0.7rem', fontWeight: 'bold', display: 'flex', justifyContent: 'center', alignItems: 'center', transition: '0.2s' },
  seatSelected: { width: '30px', height: '30px', backgroundColor: '#2ecc71', border: '1px solid #2ecc71', borderRadius: '5px 5px 10px 10px', cursor: 'pointer', color: 'white', fontSize: '0.7rem', fontWeight: 'bold', display: 'flex', justifyContent: 'center', alignItems: 'center', transform: 'scale(1.1)', transition: '0.2s' },
  seatBooked: { width: '30px', height: '30px', backgroundColor: '#ecf0f1', border: '1px solid #bdc3c7', borderRadius: '5px 5px 10px 10px', cursor: 'not-allowed', color: '#bdc3c7', fontSize: '0.7rem', fontWeight: 'bold', display: 'flex', justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'fixed', bottom: 0, left: 0, right: 0, backgroundColor: '#2c3e50', padding: '15px 20px', boxShadow: '0 -4px 10px rgba(0,0,0,0.1)', zIndex: 20 },
  payBtn: { padding: '12px 30px', backgroundColor: '#F84464', color: 'white', border: 'none', borderRadius: '5px', fontSize: '1.1rem', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 4px 6px rgba(248, 68, 100, 0.3)' },
  timerBadge: { backgroundColor: '#e74c3c', color: 'white', padding: '3px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 'bold', letterSpacing: '1px' }
};

export default SeatSelection;