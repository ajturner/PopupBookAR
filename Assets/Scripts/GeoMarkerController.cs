using UnityEngine;
using TMPro;

public class GeoMarkerController : MonoBehaviour
{
    [Tooltip("Label to show on top of marker")]
    public string markerLabel = "";

    [Tooltip("Object with a TextMesh Pro component")]
    public GameObject textObject;

    void Start()
    {
        if (textObject == null) return;
        TMP_Text text = textObject.GetComponent<TMP_Text>();
        if (text != null) text.text = markerLabel;
    }

    void LateUpdate()
    {
        // Keep the label readable: turn it to face the viewer, staying upright.
        Camera cam = Camera.main;
        if (textObject == null || cam == null) return;
        Vector3 away = textObject.transform.position - cam.transform.position;
        away.y = 0;
        if (away.sqrMagnitude > 0.0001f) textObject.transform.rotation = Quaternion.LookRotation(away);
    }
}
